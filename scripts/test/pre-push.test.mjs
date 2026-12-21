import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Exercise real Git hooks against a local bare repo. Replace the analyzer and
// asset commands so check:fast needs neither Python nor network access.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-push-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "checkout");
  fs.mkdirSync(cwd);
  // check:fast can itself run inside a Git hook with an inherited index.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  delete env.CI;
  delete env.DEEPFAMILY_CLOUD_DEV;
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
    return output;
  }
  run("init", "-q", "--template=", "-b", "main");
  run("init", "-q", "--template=", "--bare", "-b", "main", "../remote.git");
  run("config", "user.name", "Hook Test");
  run("config", "user.email", "hook@example.invalid");
  run("remote", "add", "origin", "../remote.git");
  fs.mkdirSync(path.join(cwd, "node_modules"));
  fs.mkdirSync(path.join(cwd, ".git/hooks"), { recursive: true });
  for (const name of ["pre-push", "post-checkout", "post-merge", "post-rewrite"]) {
    const hook = path.join(cwd, ".git/hooks", name);
    fs.copyFileSync(new URL(`../../.husky/${name}`, import.meta.url), hook);
    fs.chmodSync(hook, 0o755);
  }
  const scripts = {
    "contracts:security": "node scan.cjs",
    "zk:assets:fetch": "node asset.cjs fetch",
    "zk:assets:publish": "node asset.cjs publish",
  };
  write("package.json", JSON.stringify({ scripts }));
  write(
    "scan.cjs",
    'console.log("fixture analyzer ran"); process.exitCode = +process.env.SCAN_EXIT;',
  );
  write(
    "asset.cjs",
    `console.log("fixture asset", ...process.argv.slice(2));
     if (process.env.FAIL_ASSET === process.argv[2]) process.exitCode = 9;`,
  );
  env.SCAN_EXIT = "0";
  run("add", "package.json", "scan.cjs", "asset.cjs");
  commit("contracts/Family.sol", "contract Family {}");
  assert.doesNotMatch(push(["main"], 1), /fixture asset/);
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

test("a manifest push checks Slither, fetches and publishes in order, once per push", (t) => {
  const { run, commit, push, env } = fixture(t);
  const base = run("rev-parse", "main");
  commit("circuits/zk-artifacts-manifest.json", "{}");
  commit("README.md", "Followup");
  env.SCAN_EXIT = "1";
  assert.doesNotMatch(push(["main"], 1, /fixture analyzer/), /fixture asset/);
  env.SCAN_EXIT = "0";
  env.FAIL_ASSET = "fetch";
  assert.doesNotMatch(push(["main"], 1, /fixture asset fetch/), /fixture asset publish/);
  env.FAIL_ASSET = "publish";
  push(["main"], 1, /fixture asset publish --if-missing/);
  assert.equal(run("--git-dir=../remote.git", "rev-parse", "main"), base);
  delete env.FAIL_ASSET;
  const output = push(["main", "HEAD:refs/heads/with-assets"], 1);
  assert.match(
    output,
    /fixture analyzer ran.*fixture asset fetch.*fixture asset publish --if-missing/s,
  );
  assert.equal(output.match(/fixture asset/g).length, 2);
  commit("circuits/shielded-production-manifest.json", "{}");
  assert.match(push(["HEAD:refs/heads/production"], 1), /fixture asset publish/);
  commit("frontend/page.ts", "export const page = 1;");
  assert.doesNotMatch(push(["HEAD:refs/heads/production"], 0), /fixture asset/);
});

test("checkout, merge and rebase refresh the checkout without publishing", (t) => {
  const { run, commit } = fixture(t);
  const fetched = (output) => {
    assert.match(output, /fixture asset fetch --after-git/);
    assert.doesNotMatch(output, /fixture asset publish/);
  };
  run("switch", "-c", "next");
  commit("circuits/shielded-development-manifest.json", "{}");
  fetched(run("switch", "main"));
  assert.doesNotMatch(run("checkout", "--", "contracts/Family.sol"), /fixture asset/);
  fetched(run("merge", "--ff-only", "next"));
  commit("README.md", "main");
  run("switch", "next");
  commit("frontend/page.ts", "export const page = 1;");
  fetched(run("rebase", "main"));
});


test("cloud checkout, merge and rebase skip only automatic refresh; manifest pushes remain guarded", (t) => {
  const { run, commit, push, env } = fixture(t);
  env.DEEPFAMILY_CLOUD_DEV = "1";
  run("switch", "-c", "next");
  commit("circuits/shielded-development-manifest.json", "{}");
  for (const args of [["switch", "main"], ["merge", "--ff-only", "next"]]) {
    assert.doesNotMatch(run(...args), /fixture asset/);
  }
  commit("README.md", "main");
  run("switch", "next");
  commit("frontend/page.ts", "export const page = 1;");
  assert.doesNotMatch(run("rebase", "main"), /fixture asset/);

  env.SCAN_EXIT = "1";
  assert.doesNotMatch(push(["HEAD:refs/heads/cloud"], 1, /fixture analyzer/), /fixture asset/);
  env.SCAN_EXIT = "0";
  env.FAIL_ASSET = "publish";
  push(["HEAD:refs/heads/cloud"], 1, /fixture asset publish --check-public/);
  delete env.FAIL_ASSET;
  const output = push(["HEAD:refs/heads/cloud"], 1);
  assert.match(output, /fixture analyzer ran.*fixture asset fetch.*fixture asset publish --check-public/s);
  assert.doesNotMatch(output, /--if-missing/);
});
