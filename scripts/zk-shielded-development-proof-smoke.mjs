#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SHIELDED_POOL_PUBLIC_INPUTS } from "@deepfamily/protocol-core";
import { buildShieldedClaimFixture } from "../circuits/test/generate_shielded_claim_input.mjs";
import { buildShieldedFundingFixtures } from "../circuits/test/generate_shielded_funding_input.mjs";
import { SHIELDED_CIRCUITS, shieldedCircuitSource } from "./lib/zkCircuitSelection.mjs";
import { SHIELDED_DEPLOYMENT_CIRCUITS } from "./lib/zkDeploymentCatalog.mjs";
import { SHIELDED_SETUP_CIRCUITS } from "./lib/shieldedProductionSetup.mjs";
import { assertCircomIncludeClosure } from "./lib/circomSourceClosure.mjs";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const artifacts = path.join(root, "zk-artifacts", "shielded");
const cli = path.join(root, "node_modules", "snarkjs", "build", "cli.cjs");
const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const fixtures = {
  fund: () => buildShieldedFundingFixtures().initial,
  claim: () => buildShieldedClaimFixture({ claimCount: 3, remainingPeriods: 12 }).witness,
  claim32: () => {
    const witness = buildShieldedClaimFixture({ claimCount: 3, remainingPeriods: 12 }).witness;
    return { ...witness, endorsementSiblings: witness.endorsementSiblings.slice(0, 32), trustedSiblings: witness.trustedSiblings.slice(0, 32) };
  },
};
const sources = Object.fromEntries(
  Object.keys(fixtures).map((action) => [action, SHIELDED_CIRCUITS[action]]),
);
/** The witness's named public inputs, in the order the circuit declares them. */
const expectedPublicSignals = (action, witness) =>
  SHIELDED_POOL_PUBLIC_INPUTS[SHIELDED_DEPLOYMENT_CIRCUITS[action].actionId].flatMap((name) =>
    [witness[name]].flat().map(BigInt),
  );

function runSnarkjs(args) {
  return execFileSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 20 * 60 * 1000,
  });
}

/** Check every selected development artifact against the complete configured circuit manifest. */
export function verifyDevelopmentArtifacts(actions = Object.keys(SHIELDED_CIRCUITS)) {
  const manifestPath = path.join(root, "circuits/shielded-development-manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error("Run npm run zk:setup before the proof smoke");
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.schema, "deepfamily/shielded-development-keys@1");
  assert.equal(manifest.developmentOnly, true, "This smoke uses development keys only");
  assert.equal(manifest.productionReady, false, "Production keys are not allowed in this smoke");
  assert.deepEqual(
    Object.keys(manifest.circuits ?? {}).sort(),
    Object.keys(SHIELDED_CIRCUITS).sort(),
    "Development manifest must cover all configured shielded circuits",
  );
  for (const action of actions) {
    const source = SHIELDED_CIRCUITS[action];
    if (!source) throw new Error(`Unknown shielded action: ${action}`);
    const item = manifest.circuits[action];
    assert.equal(item.source, source, `Development manifest source mismatch for ${action}`);
    const spec = SHIELDED_SETUP_CIRCUITS[action];
    assert.equal(item.verifierPath ?? null, spec.verifierPath, `${action} verifier path mismatch`);
    assert.equal(
      item.verifierContractName ?? null,
      spec.verifierContractName,
      `${action} verifier name mismatch`,
    );
    for (const [file, digest] of [
      [path.join(root, shieldedCircuitSource(source)), item.sourceSha256],
      [path.join(artifacts, `${source}.r1cs`), item.r1csSha256],
      [path.join(root, `frontend/public/zk/shielded/${source}.wasm`), item.wasmSha256],
      [path.join(root, `frontend/public/zk/shielded/${source}_final.zkey`), item.zkeySha256],
      [
        path.join(root, `frontend/public/zk/shielded/${source}.vkey.json`),
        item.verificationKeySha256,
      ],
      // The receive code is verified in the browser and has no Solidity verifier.
      ...(spec.verifierPath
        ? [[path.join(root, spec.verifierPath), item.solidityVerifierSha256]]
        : []),
    ]) {
      if (!/^[0-9a-f]{64}$/.test(digest ?? "") || !fs.existsSync(file) || sha256(file) !== digest) {
        throw new Error(`${action} development artifacts changed after setup`);
      }
    }
    assertCircomIncludeClosure(
      root,
      shieldedCircuitSource(source),
      item.includeClosureSha256,
      `${action} development`,
    );
  }
  return manifest;
}

/** Repeatable, development-key-only real Groth16 proof smoke; never release evidence. */
export function smokeDevelopmentProofs(actions) {
  // An omitted selection checks all configured artifacts, including circuits without a smoke
  // fixture. Focused checks need only the selected artifacts before exercising their proofs.
  const manifest = verifyDevelopmentArtifacts(actions);
  const proofActions = actions ?? Object.keys(fixtures);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-shielded-proof-"));
  try {
    for (const action of proofActions) {
      const source = sources[action];
      if (!source) throw new Error(`Unknown smoke action: ${action}`);
      const item = manifest.circuits?.[action];
      if (item?.source !== source) {
        throw new Error(`Development manifest has no current ${action} verifier`);
      }
      const publicDirectory = path.join(root, "frontend/public/zk/shielded");
      const wasm = path.join(publicDirectory, `${source}.wasm`);
      const zkey = path.join(publicDirectory, `${source}_final.zkey`);
      const vkey = path.join(publicDirectory, `${source}.vkey.json`);
      const inputs = action === "fund"
        ? [fixtures[action](), buildShieldedFundingFixtures().continuation]
        : [fixtures[action]()];
      for (const input of inputs) {
        const inputPath = path.join(temporary, `${action}.input.json`);
        const proofPath = path.join(temporary, `${action}.proof.json`);
        const publicPath = path.join(temporary, `${action}.public.json`);
        fs.writeFileSync(inputPath, JSON.stringify(input));
        const started = Date.now();
        runSnarkjs(["groth16", "fullprove", inputPath, wasm, zkey, proofPath, publicPath]);
        const actual = JSON.parse(fs.readFileSync(publicPath, "utf8")).map(BigInt);
        assert.deepEqual(
          actual,
          expectedPublicSignals(action, input),
          `${action} public signals changed`,
        );
        const verified = runSnarkjs(["groth16", "verify", vkey, publicPath, proofPath]);
        assert.match(verified, /OK!/u, `${action} real proof did not verify`);
        console.log(`development-only ${action}${action === "fund" ? ` mode ${input.fundMode}` : ""} real proof verified in ${Date.now() - started} ms`);
      }
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const actions = process.argv.slice(2);
  if (actions.length === 2 && actions[0] === "--artifact") {
    verifyDevelopmentArtifacts([actions[1]]);
  } else {
    smokeDevelopmentProofs(actions.length > 0 ? actions : undefined);
  }
}
