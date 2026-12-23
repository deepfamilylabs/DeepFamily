import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const FAST = "check:fast";
const SLITHER = "contracts:security";
const FETCH = "zk:assets:fetch";
const PUBLISH = "zk:assets:publish -- --if-missing";
const REFRESH = "zk:assets:fetch -- --after-git";

// Exercise the real hooks in a temporary checkout with a local bare remote. A stand-in
// for npm prints each command, so check:fast needs neither Python nor network access.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-hooks-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "checkout");
  // check:fast can itself run inside a Git hook with an inherited index.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  delete env.CI;
  delete env.DEEPFAMILY_CLOUD_DEV;
  Object.assign(env, {
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(root, "empty.gitconfig"),
    GIT_AUTHOR_NAME: "Hook Test",
    GIT_AUTHOR_EMAIL: "hook@example.invalid",
    GIT_COMMITTER_NAME: "Hook Test",
    GIT_COMMITTER_EMAIL: "hook@example.invalid",
    PATH: path.join(root, "bin") + path.delimiter + process.env.PATH,
  });
  function write(file, contents) {
    const filename = path.join(cwd, file);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
  }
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
  // Both return the npm scripts that the hooks started, in order.
  const started = (output) => output.match(/(?<=^npm run ).+$/gm) ?? [];
  function passes(...args) {
    return started(run(...args));
  }
  function stops(reason, ...args) {
    const { status, output } = git(...args);
    assert.notEqual(status, 0, output);
    assert.match(output, reason);
    return started(output);
  }
  // Make one npm script fail or edit files while it runs.
  function during(script = "", action = "") {
    Object.assign(env, { DURING_SCRIPT: script, DURING_ACTION: action });
  }
  function stage(file, contents) {
    write(file, contents);
    run("add", file);
  }
  // Prepare history without the commit checks.
  function commit(file, contents) {
    stage(file, contents);
    run("commit", "--no-verify", "-qm", file);
  }

  write(
    "../bin/npm",
    '#!/usr/bin/env sh\necho "npm $*"\n[ "$2" != "$DURING_SCRIPT" ] || eval "$DURING_ACTION"\n',
  );
  fs.chmodSync(path.join(root, "bin/npm"), 0o755);
  during();
  fs.mkdirSync(path.join(cwd, "node_modules"), { recursive: true });
  run("init", "-q", "--template=", "-b", "main");
  run("init", "-q", "--template=", "--bare", "-b", "main", "../remote.git");
  run("remote", "add", "origin", "../remote.git");
  for (const name of ["pre-commit", "pre-push", "post-checkout", "post-merge", "post-rewrite"]) {
    const hook = `.git/hooks/${name}`;
    write(hook, fs.readFileSync(new URL(`../../.husky/${name}`, import.meta.url)));
    fs.chmodSync(path.join(cwd, hook), 0o755);
  }
  commit("contracts/Family.sol", "contract Family {}");
  run("push", "-q", "origin", "main");
  return { env, write, run, passes, stops, during, stage, commit };
}

test("every commit runs the fast checks, and Slither only when its result can change", (t) => {
  const { run, passes, stage } = fixture(t);
  const commit = () => passes("commit", "-qm", "Change");
  for (const file of ["frontend/page.ts", "contracts/notes.md", "scripts/dev-all.mjs"]) {
    stage(file, "changed");
    assert.deepEqual(commit(), [FAST], file);
  }
  for (const file of [
    "contracts/Family.sol",
    "contracts/family/Reader.sol",
    "hardhat.config.mjs",
    "package-lock.json",
    "circuits/zk-artifacts-manifest.json",
    "security/slither-baseline.json",
    "scripts/lib/runSlither.py",
  ]) {
    stage(file, "changed");
    assert.deepEqual(commit(), [FAST, SLITHER], file);
  }
  run("mv", "contracts/family/Reader.sol", "frontend/Reader.sol");
  assert.deepEqual(commit(), [FAST, SLITHER]);
  run("rm", "-q", "contracts/Family.sol");
  assert.deepEqual(commit(), [FAST, SLITHER]);
  assert.deepEqual(passes("commit", "-q", "--amend", "-m", "Only the message"), [FAST]);
});

test("a failed check stops the commit", (t) => {
  const { run, stops, during, stage } = fixture(t);
  const head = run("rev-parse", "HEAD");
  stage("contracts/Family.sol", "contract Family { uint value; }");
  during(FAST, "exit 1");
  assert.deepEqual(stops(/npm/, "commit", "-m", "Change"), [FAST]);
  during(SLITHER, "exit 1");
  assert.deepEqual(stops(/npm/, "commit", "-m", "Change"), [FAST, SLITHER]);
  assert.equal(run("rev-parse", "HEAD"), head);
});

test("Slither never approves contract files that the commit leaves out", (t) => {
  const { run, write, passes, stops, stage } = fixture(t);
  stage("contracts/Family.sol", "contract Family { uint value; }");
  write("contracts/Family.sol", "contract UnstagedFix {}");
  assert.deepEqual(stops(/not staged.*contracts\/Family\.sol/s, "commit", "-m", "Change"), []);
  run("restore", "contracts/Family.sol");
  write("contracts/New.sol", "contract New {}");
  assert.deepEqual(stops(/not staged.*contracts\/New\.sol/s, "commit", "-am", "Change"), []);
  run("add", "contracts/New.sol");
  assert.deepEqual(stops(/New\.sol/, "commit", "-m", "Change", "contracts/Family.sol"), []);

  write("frontend/page.ts", "unrelated work in progress");
  assert.deepEqual(passes("commit", "-qm", "Change"), [FAST, SLITHER]);
  write("contracts/Family.sol", "contract Family {}");
  run("add", "frontend/page.ts");
  assert.deepEqual(passes("commit", "-qm", "Page"), [FAST]);
  assert.deepEqual(passes("commit", "-qam", "Change"), [FAST, SLITHER]);
});

test("contract edits made during the scan stop the commit", (t) => {
  const { run, passes, stops, during, stage } = fixture(t);
  stage("contracts/Family.sol", "contract Family { uint value; }");
  during(SLITHER, "echo edit >> contracts/Family.sol");
  assert.deepEqual(stops(/not staged/, "commit", "-m", "Change"), [FAST, SLITHER]);
  run("restore", "contracts/Family.sol");
  during(SLITHER, "echo edit >> contracts/Family.sol; git add contracts");
  assert.deepEqual(stops(/staged during/, "commit", "-m", "Change"), [FAST, SLITHER]);
  during();
  assert.deepEqual(passes("commit", "-qm", "Change"), [FAST, SLITHER]);
});

test("a push sends contract changes without checking them again", (t) => {
  const { passes, commit } = fixture(t);
  commit("contracts/Family.sol", "contract Family { uint value; }");
  assert.deepEqual(passes("push", "origin", "main", "HEAD:refs/heads/feature"), []);
  assert.deepEqual(passes("push", "origin", ":refs/heads/feature"), []);
});

test("a manifest push fetches and publishes in order, once per push", (t) => {
  const { run, passes, stops, during, commit } = fixture(t);
  const remote = (...args) => run("--git-dir=../remote.git", ...args);
  const base = run("rev-parse", "main");
  commit("circuits/zk-artifacts-manifest.json", "{}");
  commit("README.md", "Followup");
  during(FETCH, "exit 1");
  assert.deepEqual(stops(/npm/, "push", "origin", "main"), [FETCH]);
  during("zk:assets:publish", "exit 1");
  assert.deepEqual(stops(/npm/, "push", "origin", "main"), [FETCH, PUBLISH]);
  assert.equal(remote("rev-parse", "main"), base);
  during();
  assert.deepEqual(passes("push", "origin", "main", "HEAD:refs/heads/copy"), [FETCH, PUBLISH]);
  commit("circuits/shielded-production-manifest.json", "{}");
  assert.deepEqual(passes("push", "origin", "HEAD:refs/heads/new"), [FETCH, PUBLISH]);
  commit("frontend/page.ts", "export const page = 1;");
  assert.deepEqual(passes("push", "origin", "HEAD:refs/heads/new"), []);

  // Another checkout moved the branch to a commit that this one never fetched.
  remote("update-ref", "refs/heads/new", remote("commit-tree", "-m", "Elsewhere", "main^{tree}"));
  assert.deepEqual(passes("push", "--force", "origin", "HEAD:refs/heads/new"), [FETCH, PUBLISH]);
});

test("a manifest push needs a checkout that matches the outgoing commit", (t) => {
  const { run, write, passes, stops, during, commit } = fixture(t);
  commit("scripts/publish-zk-assets.mjs", "publish");
  commit("circuits/zk-artifacts-manifest.json", "{}");
  run("branch", "earlier");
  commit("circuits/zk-artifacts-manifest.json", '{ "next": true }');
  assert.deepEqual(stops(/matching checkout/, "push", "origin", "earlier"), []);
  assert.deepEqual(stops(/separately/, "push", "origin", "earlier", "main"), []);
  write("scripts/publish-zk-assets.mjs", "uncommitted");
  assert.deepEqual(stops(/matching checkout/, "push", "origin", "main"), []);
  run("restore", ".");
  write("circuits/shielded-development-manifest.json", "untracked");
  assert.deepEqual(stops(/matching checkout/, "push", "origin", "main"), []);
  run("clean", "-qf", "circuits");
  during(FETCH, "echo edit >> circuits/zk-artifacts-manifest.json");
  assert.deepEqual(stops(/matching checkout/, "push", "origin", "main"), [FETCH]);
  run("restore", ".");
  during("zk:assets:publish", "echo edit >> circuits/zk-artifacts-manifest.json");
  assert.deepEqual(stops(/matching checkout/, "push", "origin", "main"), [FETCH, PUBLISH]);
  run("restore", ".");
  during();
  write("contracts/Family.sol", "contract WorkInProgress {}");
  assert.deepEqual(passes("push", "origin", "main"), [FETCH, PUBLISH]);
});

test("checkout, merge and rebase refresh the checkout without publishing", (t) => {
  const { run, passes, commit } = fixture(t);
  const refreshes = (...args) => assert.deepEqual([...new Set(passes(...args))], [REFRESH]);
  run("switch", "-c", "next");
  commit("circuits/shielded-development-manifest.json", "{}");
  refreshes("switch", "main");
  assert.deepEqual(passes("checkout", "--", "contracts/Family.sol"), []);
  refreshes("merge", "--ff-only", "next");
  commit("README.md", "main");
  run("switch", "next");
  commit("frontend/page.ts", "export const page = 1;");
  refreshes("rebase", "main");
});

test("cloud workspaces skip the automatic refresh and only check public files on push", (t) => {
  const { env, run, passes, stops, during, commit } = fixture(t);
  const checkPublic = "zk:assets:publish -- --check-public";
  env.DEEPFAMILY_CLOUD_DEV = "1";
  run("switch", "-c", "next");
  commit("circuits/shielded-development-manifest.json", "{}");
  assert.deepEqual(passes("switch", "main"), []);
  assert.deepEqual(passes("merge", "--ff-only", "next"), []);
  commit("README.md", "main");
  run("switch", "next");
  commit("frontend/page.ts", "export const page = 1;");
  assert.deepEqual(passes("rebase", "main"), []);
  during("zk:assets:publish", "exit 1");
  assert.deepEqual(stops(/npm/, "push", "origin", "next"), [FETCH, checkPublic]);
  during();
  assert.deepEqual(passes("push", "origin", "next"), [FETCH, checkPublic]);
});
