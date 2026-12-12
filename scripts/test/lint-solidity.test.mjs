import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const command = fileURLToPath(new URL("../lint-solidity.mjs", import.meta.url));

test("Solhint rejects older pragmas in handwritten contracts and skips generated verifiers", async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "deepfamily-solhint-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  for (const file of [".solhint.json", ".solhintignore"]) {
    await fs.copyFile(new URL(`../../${file}`, import.meta.url), path.join(cwd, file));
  }
  await fs.mkdir(path.join(cwd, "contracts/verifiers"), { recursive: true });
  await fs.writeFile(
    path.join(cwd, "contracts/verifiers/Verifier.sol"),
    "pragma solidity >=0.7.0 <0.9.0; contract Verifier {}",
  );

  for (const [version, status] of [
    ["^0.8.20", 1],
    ["^0.8.24", 1],
    ["^0.8.28", 0],
  ]) {
    await fs.writeFile(
      path.join(cwd, "contracts/Example.sol"),
      `pragma solidity ${version}; contract Example {}`,
    );
    const result = spawnSync(process.execPath, [command], { cwd, encoding: "utf8" });
    assert.equal(result.status, status, result.stderr || result.stdout);
    if (status) assert.match(result.stdout, /compiler-version/);
    assert.doesNotMatch(result.stdout, /Verifier\.sol/);
  }
});
