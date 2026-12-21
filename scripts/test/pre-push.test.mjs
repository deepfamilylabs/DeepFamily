import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Exercise Git's actual ref stream against a local bare repo. Only the expensive
// analyzer command is replaced, so check:fast still works without Python.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-push-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "checkout");
  fs.mkdirSync(cwd);
  // check:fast can itself run inside a Git hook with an inherited index.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  Object.assign(env, {
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(root, "empty.gitconfig"),
  });
  function git(...args) {
    const result = spawnSync("git", args, { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    return { status: result.status, output: result.stdout + result.stderr };
  }
  function run(...args) {
    const { status, output } = git(...args);
    assert.equal(status, 0, output);
    return output.trim();
  }
  function write(file, contents) {
    const filename = path.join(cwd, file);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
  }
  function commit(file, contents) {
    write(file, contents);
    run("add", file);
    run("commit", "-qm", file);
    return run("rev-parse", "HEAD");
  }
  function push(refs, expectedScans, failure) {
    const { status, output } = git("push", "origin", ...refs);
    if (failure) {
      assert.notEqual(status, 0, output);
      assert.match(output, failure);
    } else {
      assert.equal(status, 0, output);
    }
    assert.equal(output.match(/fixture analyzer ran/g)?.length ?? 0, expectedScans, output);
  }
  run("init", "-q", "--template=", "-b", "main");
  run("init", "-q", "--template=", "--bare", "-b", "main", "../remote.git");
  run("config", "user.name", "Hook Test");
  run("config", "user.email", "hook@example.invalid");
  run("remote", "add", "origin", "../remote.git");
  const hook = path.join(cwd, ".git/hooks/pre-push");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.copyFileSync(new URL("../../.husky/pre-push", import.meta.url), hook);
  fs.chmodSync(hook, 0o755);
  const scripts = { "contracts:security": "node scan.cjs" };
  write("package.json", JSON.stringify({ scripts }));
  write(
    "scan.cjs",
    'console.log("fixture analyzer ran"); process.exitCode = +process.env.SCAN_EXIT;',
  );
  env.SCAN_EXIT = "0";
  run("add", "package.json", "scan.cjs");
  commit("contracts/Family.sol", "contract Family {}");
  push(["main"], 1);
  return { run, write, commit, push, env };
}

test("pre-push checks all outgoing commits once and propagates analyzer failures", (t) => {
  const { run, commit, push, env } = fixture(t);
  const base = commit("frontend/page.ts", "export const page = 1;");
  push(["main", "HEAD:refs/heads/ui"], 0);
  push([":refs/heads/ui"], 0);
  commit("contracts/Family.sol", "contract Family { uint value; }");
  commit("README.md", "Example");
  env.SCAN_EXIT = "7";
  push(["main", "HEAD:refs/heads/feature"], 1, /fixture analyzer ran/);
  assert.equal(run("--git-dir=../remote.git", "rev-parse", "main"), base);
  env.SCAN_EXIT = "0";
  push(["HEAD:refs/heads/feature"], 1);
  push(["main"], 1);
});

test("pre-push protects outgoing sources and includes build and analyzer inputs", (t) => {
  const { run, write, commit, push } = fixture(t);
  commit("hardhat.config.mjs", "export default {};");
  write("contracts/Family.sol", "contract UncommittedFix {}");
  push(["main"], 0, /inputs differ/);
  run("restore", "contracts/Family.sol");
  write("frontend/page.ts", "unrelated work in progress");
  push(["main"], 1);
  commit("package-lock.json", "{}");
  push(["main"], 1);
  commit("security/slither-baseline.json", "{}");
  push(["main"], 1);
  run("rm", "contracts/Family.sol");
  run("commit", "-qm", "Remove contract");
  push(["main"], 1);
});

test("pre-push never substitutes the current branch for another outgoing contract revision", (t) => {
  const { run, commit, push } = fixture(t);
  commit("contracts/family/Reader.sol", "contract Reader {}");
  run("branch", "earlier");
  commit("contracts/family/Reader.sol", "contract Reader { uint value; }");
  push(["earlier"], 0, /inputs differ/);
  push(["earlier", "main"], 0, /separate push/);
  run("tag", "release");
  push(["main", "release"], 1);
});
