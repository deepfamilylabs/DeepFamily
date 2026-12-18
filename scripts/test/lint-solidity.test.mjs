import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const command = fileURLToPath(new URL("../lint-solidity.mjs", import.meta.url));

test("Solhint fails on warnings, errors, suppressed rules and unverified exclusions", async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "deepfamily-solhint-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const run = (expected, diagnostic) => {
    const result = spawnSync(process.execPath, [command], { cwd, encoding: "utf8" });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, expected, output);
    assert.match(output, diagnostic);
    assert.doesNotMatch(result.stdout, /PersonCommitmentVerifier\.sol/);
  };
  for (const file of [".solhint.json", ".solhintignore"]) {
    await fs.copyFile(new URL(`../../${file}`, import.meta.url), path.join(cwd, file));
  }
  const verifiers = path.join(cwd, "contracts/verifiers");
  await fs.cp(new URL("../../contracts/verifiers", import.meta.url), verifiers, {
    recursive: true,
  });
  const source = path.join(cwd, "contracts/Example.sol");
  const contract = "contract Example { uint256 public value; }";
  for (const version of ["^0.8.20", "^0.8.24"]) {
    await fs.writeFile(source, `pragma solidity ${version}; ${contract}`);
    run(1, /compiler-version/);
  }
  await fs.writeFile(source, `pragma solidity ^0.8.28; ${contract}`);
  run(0, /zero errors and warnings/);
  const hidden = path.join(verifiers, ".nested");
  await fs.mkdir(hidden);
  await fs.writeFile(
    path.join(hidden, "Hidden.sol"),
    "pragma solidity ^0.8.28; contract Hidden {}",
  );
  run(1, /no-empty-blocks/);
  await fs.rm(hidden, { recursive: true });
  const extra = path.join(verifiers, "ManualVerifier.sol");
  await fs.writeFile(extra, "pragma solidity ^0.8.28; contract ManualVerifier {}");
  run(1, /no-empty-blocks/);
  await fs.writeFile(
    extra,
    "pragma solidity ^0.8.28;\n// solhint-disable-next-line no-empty-blocks\ncontract ManualVerifier {}",
  );
  run(1, /suppression is forbidden/);
  await fs.rm(extra);
  await fs.appendFile(path.join(verifiers, "MintDisclosureVerifier.sol"), "// changed\n");
  run(1, /stale source/);
  await fs.appendFile(path.join(cwd, ".solhintignore"), "contracts/Example.sol\n");
  run(1, /Only manifest-bound generated verifiers/);
});
