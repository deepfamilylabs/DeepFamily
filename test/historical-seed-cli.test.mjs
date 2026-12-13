import { expect } from "chai";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function runSeed(...files) {
  const temp = mkdtempSync(path.join(tmpdir(), "deepfamily-seed-"));
  try {
    const names = files.map((people, index) => {
      const file = path.join(temp, `family-${index}.json`);
      const members = people.map((fullName) => ({
        fullName, birthYear: 1900, gender: 1, mintNFT: fullName !== "Skip",
        storyData: fullName === "Sealed" ? { summary: "A pending record" } : undefined,
      }));
      writeFileSync(file, JSON.stringify({ familyName: "Fixture", members }));
      return path.relative(path.join(root, "data/persons"), file);
    });
    const result = spawnSync(process.execPath, [
      "--import", "./test/fixtures/historical-seed-cli.mjs", "scripts/seed-historical.mjs",
    ], { cwd: root, encoding: "utf8", env: { HISTORICAL_DATA_FILES: names.join(",") } });
    if (result.error) throw result.error;
    return { status: result.status, output: result.stdout + result.stderr };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

describe("Historical import CLI", function () {
  it("reports both failures, continues with other people and files, and exits nonzero", function () {
    const { status, output } = runSeed(["EndorseFailure", "MintFailure", "Resumed"], ["Skip"]);
    expect(status, output).to.equal(1);
    expect(output).not.to.include("EndorseFailure");
    expect(output).not.to.include("MintFailure");
    expect(output).to.include("Member #1 (Endorsement): endorsement rejected");
    expect(output).to.include("Member #2 (Mint): mint rejected");
    expect(output).to.include("NFT minted, tokenId: 42");
    expect(output).to.include("Total Results: 1/2 files succeeded");
    expect(output).to.include("Total NFTs: 1");
  });

  it("allows an already endorsed version and explicit mint opt-outs", function () {
    const { status, output } = runSeed(["Resumed", "Skip"]);
    expect(status, output).to.equal(0);
    expect(output).to.include("minted this run: 1; skipped by config: 1");
  });

  it("reports an incomplete sealed story as a failed import", function () {
    const { status, output } = runSeed(["Sealed"]);
    expect(status, output).to.equal(1);
    expect(output).to.include("Member #1 (Story): NFT #43 was sealed");
  });

  it("refuses to resume a different first version after a race", function () {
    const { status, output } = runSeed(["Conflict"]);
    expect(status, output).to.equal(1);
    expect(output).to.include("does not match the source family relationships");
    expect(output).not.to.include("Endorsing version");
  });
});
