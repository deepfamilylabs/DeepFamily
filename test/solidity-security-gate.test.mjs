import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { currentShieldedCandidateManifest } from "../scripts/lib/shieldedArtifacts.mjs";
import {
  evaluateSlitherReport,
  assertSlitherCoverage,
  assertBaselineSources,
  prepareCurrentBuildInfo,
  SLITHER_VERSION,
} from "../scripts/check-solidity-security.mjs";
import {
  SLITHER_PYTHON_VERSION,
  resolveSlitherPython,
  slitherVenvPython,
} from "../scripts/lib/slitherEnvironment.mjs";
import { parseArguments as parseSlitherSetupArguments } from "../scripts/setup-slither.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const verifier = "contracts/verifiers/MintDisclosureVerifier.sol";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const verifierDigest = digest(fs.readFileSync(path.join(projectRoot, verifier)));
const baseline = (findings = []) => ({
  version: 1,
  slitherVersion: SLITHER_VERSION,
  sourceSha256: findings.length ? { [verifier]: verifierDigest } : {},
  findings,
});
const review = {
  id: "a".repeat(64),
  check: "incorrect-return",
  impact: "High",
  sources: [verifier],
  subject: `MintDisclosureVerifier.verifyProof(...) (${verifier}#77-209)`,
  reason: "The generated verifier exits its own stateless call with an ABI false result.",
};
const element = (source) => ({ source_mapping: { filename_relative: source } });
const verifierFinding = {
  id: review.id,
  check: review.check,
  impact: review.impact,
  description: review.subject,
  elements: [element(verifier)],
};
const finding = (overrides = {}) => ({
  id: "finding-a",
  check: "reentrancy-eth",
  impact: "High",
  description: "Example finding",
  ...overrides,
});
const report = (detectors) => ({ success: true, error: null, results: { detectors } });

describe("Solidity security gate", function () {
  it("enforces the checked-in exception policy during direct Hardhat test runs", () => {
    const file = path.join(projectRoot, "security/slither-baseline.json");
    assertBaselineSources(JSON.parse(fs.readFileSync(file, "utf8")), projectRoot);
  });

  it("rejects hand-written reviews, lookalike verifiers and mixed source exceptions", () => {
    for (const sources of [
      ["contracts/shielded/ShieldedNativePool.sol"],
      ["contracts/verifiers/HandwrittenVerifier.sol"],
      ["contracts/verifiers/../family/DeepFamily.sol"],
      ["node_modules/poseidon-solidity/PoseidonT3.sol"],
      [verifier, "contracts/family/DeepFamily.sol"],
    ]) {
      const candidate = baseline([{ ...review, sources }]);
      assert.throws(() => assertBaselineSources(candidate, projectRoot), /Only generated verifier/);
      assert.throws(
        () => evaluateSlitherReport(report([verifierFinding]), candidate),
        /Only generated verifier/,
      );
    }
    for (const change of [{ check: "arbitrary-send-eth" }, { impact: "Medium" }]) {
      assert.throws(
        () => assertBaselineSources(baseline([{ ...review, ...change }]), projectRoot),
        /Only generated verifier/,
      );
    }
  });

  it("expires a review after source edits even if the baseline digest is also edited", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-slither-review-test-"));
    try {
      for (const file of [
        verifier,
        "circuits/zk-artifacts-manifest.json",
        currentShieldedCandidateManifest({ root: projectRoot }),
      ]) {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(projectRoot, file), target);
      }
      const reviewed = baseline([review]);
      assertBaselineSources(reviewed, root);
      assert.throws(
        () => assertBaselineSources({ ...reviewed, findings: [] }, root),
        /do not match/,
      );
      const source = path.join(root, verifier);
      fs.appendFileSync(source, "// changed\n");
      assert.throws(() => assertBaselineSources(reviewed, root), /review is stale/);
      reviewed.sourceSha256[verifier] = digest(fs.readFileSync(source));
      assert.throws(() => assertBaselineSources(reviewed, root), /verifier manifest/);
      assert.throws(
        () => assertBaselineSources({ ...reviewed, sourceSha256: undefined }, root),
        /Missing/,
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects zero analysis, partial production coverage and a missing detector catalog", () => {
    const valid = {
      analysis: {
        contracts: 3,
        detectors: 102,
        hashSeed: "0",
        callOrder: "source-position-v1",
        sources: ["contracts/Pool.sol"],
      },
    };
    assertSlitherCoverage(valid, ["contracts/Pool.sol"]);
    assert.throws(
      () => assertSlitherCoverage({ success: true, results: {} }, ["contracts/Pool.sol"]),
      /cover/,
    );
    assert.throws(
      () => assertSlitherCoverage({ analysis: { ...valid.analysis, contracts: 0 } }, []),
      /cover/,
    );
    assert.throws(() => assertSlitherCoverage(valid, ["contracts/Other.sol"]), /cover/);
    assert.throws(
      () => assertSlitherCoverage({ analysis: { ...valid.analysis, detectors: 101 } }, []),
      /cover/,
    );
  });
  it("rejects analyzer failures even when a detector array is present", () => {
    assert.throws(
      () =>
        evaluateSlitherReport(
          { ...report([]), success: false, error: "AST parsing failed" },
          baseline(),
        ),
      /did not finish/,
    );
    assert.throws(() => evaluateSlitherReport({ success: true }, baseline()), /did not finish/);
    assert.equal(
      evaluateSlitherReport({ success: true, error: null, results: {} }, baseline()).findings
        .length,
      0,
    );
  });

  it("blocks High, Medium and Low findings while retaining informational and optimization diagnostics", () => {
    const result = evaluateSlitherReport(
      report([
        finding(),
        finding({ id: "finding-b", impact: "Medium" }),
        finding({ id: "finding-c", impact: "Low" }),
        finding({ id: "finding-d", impact: "Informational" }),
        finding({ id: "finding-e", impact: "Optimization" }),
      ]),
      baseline(),
    );
    assert.deepEqual(
      result.unexpected.map(({ impact }) => impact),
      ["High", "Medium", "Low"],
    );
    assert.equal(result.findings.length, 5);
    assert.deepEqual(result.counts, {
      High: 1,
      Medium: 1,
      Low: 1,
      Informational: 1,
      Optimization: 1,
    });
  });

  it("requires an exact reviewed verifier finding and rejects broad or obsolete exceptions", () => {
    const candidate = baseline([review]);
    const scan = report([verifierFinding]);
    assert.equal(evaluateSlitherReport(scan, candidate).unexpected.length, 0);
    assert.equal(evaluateSlitherReport(scan, baseline()).unexpected.length, 1);
    assert.throws(() => evaluateSlitherReport(report([]), candidate), /obsolete/);
    for (const change of [{ reason: "ignore" }, { id: "*" }, { subject: "Other.verifyProof()" }]) {
      assert.throws(
        () => evaluateSlitherReport(scan, baseline([{ ...review, ...change }])),
        /rationale/,
      );
    }
    assert.throws(
      () =>
        evaluateSlitherReport(
          report([{ ...verifierFinding, check: "another-detector" }]),
          candidate,
        ),
      /metadata changed/,
    );
    assert.throws(
      () => evaluateSlitherReport(scan, baseline([review, review])),
      /exact finding ID/,
    );
    assert.throws(
      () =>
        evaluateSlitherReport(report([finding({ id: review.id }), verifierFinding]), baseline()),
      /duplicate/,
    );
  });

  it("checks the actual detector path even when the ID and verifier label match", () => {
    const caller = element("contracts/family/DeepFamily.sol");
    for (const elements of [undefined, [], [{}], [caller], [element(verifier), caller]]) {
      assert.throws(
        () => evaluateSlitherReport(report([{ ...verifierFinding, elements }]), baseline([review])),
        /does not match the reviewed generated verifier/,
      );
    }
  });

  it("selects only referenced compiler inputs and rejects stale source contents", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-slither-gate-test-"));
    try {
      for (const directory of ["contracts", "artifacts/contracts/Pool.sol", "artifacts/build-info"])
        fs.mkdirSync(path.join(root, directory), { recursive: true });
      const write = (file, value) => fs.writeFileSync(path.join(root, file), JSON.stringify(value));
      const source = "pragma solidity ^0.8.24; contract Pool {}\n";
      fs.writeFileSync(path.join(root, "contracts/Pool.sol"), source);
      write("artifacts/contracts/Pool.sol/Pool.json", {
        sourceName: "contracts/Pool.sol",
        contractName: "Pool",
        buildInfoId: "current",
      });
      write("artifacts/build-info/current.json", {
        id: "current",
        solcVersion: "0.8.28",
        userSourceNameMap: { "contracts/Pool.sol": "project/contracts/Pool.sol" },
        input: {
          language: "Solidity",
          sources: { "project/contracts/Pool.sol": { content: source } },
        },
      });
      write("artifacts/build-info/current.output.json", {
        id: "current",
        output: { contracts: { "project/contracts/Pool.sol": { Pool: {} } } },
      });
      write("artifacts/build-info/obsolete.json", { notValidBuildInfo: true });
      const selected = path.join(root, "selected");
      assert.deepEqual(prepareCurrentBuildInfo(root, selected), {
        compilations: 1,
        sources: ["contracts/Pool.sol"],
      });
      assert.deepEqual(fs.readdirSync(path.join(selected, "build-info")), [
        "current.json",
        "current.output.json",
      ]);
      fs.writeFileSync(path.join(root, "contracts/Unbuilt.sol"), "contract Unbuilt {}\n");
      assert.throws(
        () => prepareCurrentBuildInfo(root, path.join(root, "incomplete")),
        /No current artifact/,
      );
      fs.rmSync(path.join(root, "contracts/Unbuilt.sol"));
      for (const directive of ["slither-disable-next-line", "slither-disable-start"]) {
        fs.writeFileSync(
          path.join(root, "contracts/Pool.sol"),
          `  // ${directive} incorrect-return\n${source}`,
        );
        assert.throws(
          () => prepareCurrentBuildInfo(root, path.join(root, "ignored")),
          /suppression/,
        );
      }
      fs.writeFileSync(path.join(root, "contracts/Pool.sol"), source);
      fs.appendFileSync(path.join(root, "contracts/Pool.sol"), "// changed\n");
      assert.throws(
        () => prepareCurrentBuildInfo(root, path.join(root, "stale")),
        /Stale compiler input/,
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("prefers an explicit interpreter, then the project analyzer environment", () => {
    const root = "/repo";
    const local = slitherVenvPython(root, "linux");
    assert.equal(local, path.join(root, ".venv-slither", "bin", "python"));
    assert.equal(
      slitherVenvPython(root, "win32"),
      path.join(root, ".venv-slither", "Scripts", "python.exe"),
    );
    const resolve = (env, present) =>
      resolveSlitherPython({
        root,
        env,
        platform: "linux",
        exists: (file) => present && file === local,
      });
    assert.equal(resolve({ SOLIDITY_SECURITY_PYTHON: "/opt/py" }, true), "/opt/py");
    assert.equal(resolve({}, true), local);
    assert.equal(resolve({}, false), "python3");
    assert.deepEqual(parseSlitherSetupArguments([]), { python: "python3" });
    assert.deepEqual(parseSlitherSetupArguments(["--python", "python3.14"]), {
      python: "python3.14",
    });
    assert.throws(() => parseSlitherSetupArguments(["--python"]), /Usage/);
  });

  it("runs the same pinned setup and check in CI", () => {
    const root = projectRoot;
    const workflow = fs.readFileSync(
      path.join(root, ".github/workflows/solidity-security.yml"),
      "utf8",
    );
    assert.match(
      workflow,
      new RegExp(`python-version: "${SLITHER_PYTHON_VERSION.replaceAll(".", "\\.")}"`),
    );
    assert.match(workflow, /run: npm run contracts:security:setup\n/);
    assert.match(workflow, /run: npm run contracts:security\n/);
    const scripts = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts;
    assert.equal(scripts["contracts:security:setup"], "node scripts/setup-slither.mjs");
    assert.equal(scripts["contracts:security"], "node scripts/check.mjs solidity");
  });
});
