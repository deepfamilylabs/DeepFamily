import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkPlan, runCheckProfile } from "../check.mjs";

test("fast checks do not need downloaded proving artifacts or the Solidity analyzer", () => {
  const commands = checkPlan("fast");
  assert.deepEqual(commands[0], [process.execPath, "scripts/check-snarkjs-runtime.mjs"]);
  assert.deepEqual(
    commands.find((command) => command[1] === "--test"),
    [process.execPath, "--test", "frontend/scripts/test/*.test.mjs", "scripts/test/*.test.mjs"],
  );
  const fast = commands.map((command) => command.join(" ")).join("\n");
  assert.match(fast, /frontend:typecheck/);
  assert.match(fast, /check-chain-client-boundaries/);
  assert.match(fast, /generate-shielded-signal-layout.mjs --check/);
  assert.match(fast, /check-solidity-security.mjs --baseline-only/);
  assert.match(fast, /lint-solidity.mjs/);
  assert.doesNotMatch(fast, /zk:check|contracts:check|browser:check/);
});

test("a failed check stops the profile, preserves its exit code and records incomplete coverage", async () => {
  const calls = [];
  let saved;
  const result = await runCheckProfile("fast", {
    run: async (command, env) => {
      calls.push(command);
      assert.equal(env.CSP_SCAN_FAIL_ON_REPORT, "1");
      assert.equal(env.CSP_SCAN_WORKERS, "1");
      assert.equal(env.CSP_SCAN_MODE, "preview");
      assert.equal(env.CSP_SCAN_SKIP_BUILD, "0");
      return { code: calls.length === 2 ? 7 : 0 };
    },
    save: async (report) => {
      saved = report;
    },
  });
  assert.equal(result.exitCode, 7);
  assert.equal(calls.length, 2);
  assert.equal(saved.status, "failed");
  assert.equal(saved.completed, 2);
  assert(saved.total > saved.completed);
});

test("complete checks include fast, circuits, browser, real proofs and static contract security", () => {
  const all = checkPlan("all")
    .map((command) => command.join(" "))
    .join("\n");
  for (const required of [
    "frontend:lint",
    "test:circuits",
    "contracts:check",
    "zk:check",
    "csp:scan",
    "browser:check",
    "check-solidity-security",
    "git diff --exit-code -- frontend/src/abi",
  ])
    assert(all.includes(required), required);
  const { scripts } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url)));
  assert.match(scripts["contracts:check"], /^npm test -- --no-compile && /);
  assert.match(
    scripts.test,
    /^npm run lint && npm run test:protocol && npm run test:chain-client && /,
  );
  assert.equal(scripts.lint, "node scripts/check.mjs lint");
  assert.deepEqual(checkPlan("lint"), [
    [process.execPath, "scripts/lint-solidity.mjs"],
    [process.execPath, "scripts/check-solidity-security.mjs", "--baseline-only"],
    ["npm", "run", "build", "--", "--force"],
    [process.execPath, "scripts/check-solidity-security.mjs"],
  ]);
  assert.equal(checkPlan("all").filter((command) => command.includes("contracts:check")).length, 1);
  assert.throws(() => checkPlan("unknown"), /Unknown check profile/);
});
