import "../hardhat-test-setup.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect } from "chai";
import hre from "hardhat";
import {
  deployShieldedPoolVerifierAdapter,
  deployUnifiedVerifierAdapter,
} from "./helpers/unifiedVerifierAdapter.mjs";
import { poseidon2, poseidon8 } from "poseidon-lite";
import {
  SECONDS_PER_DAY,
  SHIELDED_POOL_ACTION,
  SHIELDED_POOL_PUBLIC_INPUTS,
  buildShieldedPoolPublicInputs,
  computeShieldedAllocationKeyCommitment,
  computeShieldedBudgetNoteCommitment,
  computeShieldedBudgetOwnerAuthorization,
  computeShieldedIdentityBudgetNoteCommitment,
  getShieldedBudgetCommitments,
  encodePublicShieldedBudgetEnvelope,
  computeShieldedDummyInputNullifier,
  computeShieldedDummyInputNullifierForSlot,
  computeShieldedDummyPeriodNullifier,
  computeShieldedEnrollmentCommitment,
  computeShieldedEnrollmentNullifier,
  computeShieldedValueOwnerCommitment,
  computeShieldedPeriodNullifier,
  computeShieldedPolicyCommitment,
  computeShieldedScopedPurpose,
  computeShieldedSpendNullifier,
  computeShieldedBudgetUseNullifier,
  computeShieldedValueNoteCommitment,
  computeLineageEndorsementLeaf,
  computeLineageParentsDigest,
  computeLineageTrustedLeaf,
  createLineageTree,
  decryptShieldedNote,
  deriveShieldedHeirKeyMaterial,
  deriveShieldedViewPublicKey,
  deriveShieldedReceivePublicKey,
  deriveShieldedReceiveOwnerNonce,
  splitShieldedViewPublicKey,
  encodeShieldedBudgetNotePayload,
  encodeShieldedValueNotePayload,
  encryptShieldedNote,
  emptyShieldedReceiveAuthorizations,
  verifyShieldedNotePayload,
  encodeGroth16AbcProofData,
  normalizeGroth16Proof,
} from "@deepfamily/protocol-core";
import { buildLineageFixture } from "../circuits/test/generate_lineage_fixture.mjs";
import { buildShieldedClaimFixture } from "../circuits/test/generate_shielded_claim_input.mjs";
import { buildShieldedFundingFixtures } from "../circuits/test/generate_shielded_funding_input.mjs";
import { SHIELDED_CIRCUITS, shieldedCircuitSource } from "../scripts/lib/zkCircuitSelection.mjs";
import { currentShieldedCandidateManifest } from "../scripts/lib/shieldedArtifacts.mjs";
import { SHIELDED_SETUP_CIRCUITS } from "../scripts/lib/shieldedProductionSetup.mjs";
import { verifierSource } from "../lib/contractSources.js";
import {
  authorizeMockReceive,
  deployMockReceiveAuthorization,
} from "./helpers/shieldedReceiveAuthorization.mjs";
import {
  fixtureFundReceive,
  fixtureReceiveBinding,
} from "../circuits/test/shielded_budget_fixture.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const PUBLIC_ARTIFACTS = path.join(ROOT, "frontend", "public", "zk", "shielded");
const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const PERIOD_DAYS = 7n;
const PERIOD = PERIOD_DAYS * SECONDS_PER_DAY;
const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const zeroData = () => ({
  inputShardIds: [0n, 0n],
  inputRoots: [0n, 0n],
  inputNullifiers: [0n, 0n],
  periodNullifiers: Array(3).fill(0n),
  outputCommitments: [0n, 0n],
  outputCiphertexts: ["0x", "0x"],
  relation0: 0n,
  relation1: 0n,
  asOf: 0n,
  lineageCheckpointId: 0n,
  fundMode: 0n,
  budgetKind: 0n,
  receiveAuthorizations: emptyShieldedReceiveAuthorizations(),
});

async function prepareFundReceive(pool, data, witness) {
  const receive = fixtureFundReceive(witness);
  await authorizeMockReceive(hre, pool, data, 3, [receive.receiveBinding, 0n]);
  return receive;
}

async function prepareTransferReceive(pool, data, recipients, inputOwnerSecret) {
  const receive = {
    receiveAuthorizationAliases: ["0", "0"],
    receiveSalts: ["0", "0"],
    receiveKeyModes: ["0", "0"],
    receiveViewKeyLo: ["0", "0"],
    receiveViewKeyHi: ["0", "0"],
  };
  const bindings = recipients.map((recipient, slot) => {
    if (recipient.ownerSecret === inputOwnerSecret) return 0n;
    const view = splitShieldedViewPublicKey(recipient.viewingKey);
    const alias = 99101n + BigInt(slot);
    const salt = 99201n + BigInt(slot);
    receive.receiveAuthorizationAliases[slot] = String(alias);
    receive.receiveSalts[slot] = String(salt);
    receive.receiveViewKeyLo[slot] = String(view.viewKeyLo);
    receive.receiveViewKeyHi[slot] = String(view.viewKeyHi);
    return fixtureReceiveBinding(
      alias,
      recipient.ownerCommitment,
      0n,
      view.viewKeyLo,
      view.viewKeyHi,
      salt,
    );
  });
  await authorizeMockReceive(hre, pool, data, 4, bindings);
  return receive;
}

/** Use the single-input route when possible; pad multiple inputs to four slots. */
function valueSpendInputs({ notes, ownerSecrets, memberships, roots, chainId, poolAddress }) {
  const scope = { chainId, poolAddress };
  const capacity = notes.length === 1 ? 1 : 4;
  const fill = (values) =>
    Array.from({ length: capacity }, (_, slot) => String(values[slot] ?? 0n));
  return {
    data: {
      inputShardIds: Array(capacity).fill(0n),
      inputRoots: Array.from({ length: capacity }, (_, slot) => roots[slot] ?? roots[0]),
      inputNullifiers: Array.from({ length: capacity }, (_, slot) =>
        notes[slot]
          ? computeShieldedSpendNullifier(
              { ownerSecret: ownerSecrets[slot], noteCommitment: notes[slot].commitment },
              scope,
            )
          : computeShieldedDummyInputNullifierForSlot(
              ownerSecrets[0],
              notes[0].commitment,
              slot,
              scope,
            ),
      ),
    },
    witness: {
      inputEnabled: Array.from({ length: capacity }, (_, slot) =>
        slot < notes.length ? "1" : "0",
      ),
      inputOwnerSecrets: fill(ownerSecrets),
      inputAmounts: fill(notes.map((note) => note.amount)),
      inputNonces: fill(notes.map((note) => note.nonce)),
      inputCiphertextHashes: fill(notes.map((note) => note.ciphertextHashField)),
      inputDepths: fill(memberships.map((proof) => proof.depth)),
      inputIndices: fill(memberships.map((proof) => proof.index)),
      inputSiblings: Array.from(
        { length: capacity },
        (_, slot) => memberships[slot]?.siblings ?? Array(32).fill("0"),
      ),
    },
  };
}

/** Ordered verifier inputs of a witness that uses the circuit's named public inputs. */
const claimSignalsOf = (witness) =>
  SHIELDED_POOL_PUBLIC_INPUTS[SHIELDED_POOL_ACTION.Claim].flatMap((name) =>
    [witness[name]].flat().map(BigInt),
  );

function circuitFiles(action, manifest) {
  manifest ??= JSON.parse(
    fs.readFileSync(path.join(ROOT, currentShieldedCandidateManifest({ root: ROOT })), "utf8"),
  );
  const source = SHIELDED_CIRCUITS[action];
  assert.ok(source, `Unknown shielded circuit action: ${action}`);
  return {
    source,
    contractName: manifest.circuits[action].verifierContractName,
    circuit: path.join(ROOT, shieldedCircuitSource(source)),
    wasm: path.join(PUBLIC_ARTIFACTS, `${source}.wasm`),
    zkey: path.join(PUBLIC_ARTIFACTS, `${source}_final.zkey`),
    vkey: path.join(PUBLIC_ARTIFACTS, `${source}.vkey.json`),
    verifier: path.join(ROOT, manifest.circuits[action].verifierPath),
  };
}

function checkedCurrentArtifacts(actions) {
  actions = [
    ...new Set(
      actions.flatMap((action) =>
        action === "claim"
          ? ["claim", "claim32"]
          : action === "privateTransfer" || action === "unshield"
            ? [action, `${action}4`]
            : [action],
      ),
    ),
  ];
  const manifestFile = path.join(ROOT, currentShieldedCandidateManifest({ root: ROOT }));
  if (!fs.existsSync(manifestFile)) return { missing: [manifestFile] };
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const development = manifest.schema === "deepfamily/shielded-development-keys@1";
  const production = manifest.schema === "deepfamily/shielded-production-artifacts@1";
  assert.ok(development || production, "Unknown current shielded artifact manifest schema");
  assert.equal(manifest.developmentOnly, development);
  assert.equal(manifest.productionReady, production);
  if (production) assert.equal(manifest.status, "production");
  assert.deepEqual(Object.keys(manifest.circuits).sort(), Object.keys(SHIELDED_CIRCUITS).sort());
  for (const action of actions) {
    const item = manifest.circuits[action];
    const contractName = SHIELDED_SETUP_CIRCUITS[action].verifierContractName;
    assert.equal(item.source, SHIELDED_CIRCUITS[action]);
    assert.equal(item.verifierContractName, contractName);
    assert.equal(item.verifierPath, verifierSource(contractName));
  }
  const paths = [
    manifestFile,
    ...actions.flatMap((action) =>
      Object.entries(circuitFiles(action, manifest))
        .filter(([kind]) => kind !== "source" && kind !== "contractName")
        .map(([, file]) => file),
    ),
  ];
  const missing = paths.filter((file) => !fs.existsSync(file));
  if (missing.length > 0) {
    assert.equal(
      production,
      false,
      `Current production proof artifacts are missing: ${missing.join(", ")}`,
    );
    return { missing };
  }

  for (const action of actions) {
    const files = circuitFiles(action, manifest);
    const item = manifest.circuits?.[action];
    assert.equal(item?.source, files.source, `Missing current manifest entry for ${action}`);
    for (const [kind, digest] of [
      ["circuit", item.sourceSha256],
      ["wasm", item.wasmSha256],
      ["zkey", item.zkeySha256],
      ["vkey", item.verificationKeySha256],
      ["verifier", development ? item.solidityVerifierSha256 : item.verifierSha256],
    ]) {
      assert.equal(
        sha256(files[kind]),
        digest,
        `${action} ${kind} differs from the current public artifact manifest`,
      );
    }
    assert.equal(
      JSON.parse(fs.readFileSync(files.vkey, "utf8")).nPublic,
      SHIELDED_SETUP_CIRCUITS[action].publicSignals,
    );
  }
  return { manifest };
}

async function deployCurrentGeneratedVerifiers(actions, signer) {
  actions = [
    ...new Set(
      actions.flatMap((action) =>
        action === "claim"
          ? ["claim", "claim32"]
          : action === "privateTransfer" || action === "unshield"
            ? [action, `${action}4`]
            : [action],
      ),
    ),
  ];
  // Compile the named contracts matching the current public proving keys and deploy only to
  // Hardhat's in-process test chain. These measurements are never release evidence.
  const compilerModule = path.join(
    ROOT,
    "node_modules",
    "hardhat",
    "dist",
    "src",
    "internal",
    "builtin-plugins",
    "solidity",
    "build-system",
    "compiler",
    "index.js",
  );
  const { getCompiler } = await import(pathToFileURL(compilerModule).href);
  const compiler = await getCompiler("0.8.28", { preferWasm: false });
  const sources = Object.fromEntries(
    actions.map((action) => [
      `${action}.sol`,
      { content: fs.readFileSync(circuitFiles(action).verifier, "utf8") },
    ]),
  );
  const compiled = await compiler.compile({
    language: "Solidity",
    sources,
    settings: {
      optimizer: { enabled: true, runs: 1 },
      evmVersion: "cancun",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  });
  const errors = compiled.errors?.filter((entry) => entry.severity === "error") ?? [];
  assert.deepEqual(
    errors,
    [],
    `Current public verifier compilation failed: ${JSON.stringify(errors)}`,
  );
  const deployed = {};
  for (const action of actions) {
    const artifact = compiled.contracts[`${action}.sol`][circuitFiles(action).contractName];
    const factory = new hre.ethers.ContractFactory(
      artifact.abi,
      `0x${artifact.evm.bytecode.object}`,
      signer,
    );
    deployed[action] = await factory.deploy();
    await deployed[action].waitForDeployment();
  }
  return deployed;
}

async function encryptPayloadNote(input, payload) {
  const ciphertext = await encryptShieldedNote({
    recipientPublicKey: input.viewingKey,
    payload,
    chainId: input.chainId,
    poolAddress: input.poolAddress,
  });
  const ciphertextHex = hre.ethers.hexlify(ciphertext);
  const ciphertextHashField = BigInt(hre.ethers.keccak256(ciphertextHex)) % FIELD;
  return { payload, ciphertext, ciphertextHex, ciphertextHashField };
}

async function encryptValueNote(input) {
  const ownerCommitment = computeShieldedValueOwnerCommitment(input.ownerSecret, input.nonce);
  const payload = encodeShieldedValueNotePayload(
    {
      ownerCommitment,
      amount: input.amount,
      nonce: input.nonce,
    },
    input,
  );
  const encrypted = await encryptPayloadNote(input, payload);
  const commitment = computeShieldedValueNoteCommitment(
    {
      ownerCommitment,
      amount: input.amount,
      nonce: input.nonce,
      ciphertextHashField: encrypted.ciphertextHashField,
    },
    input,
  );
  return { ownerCommitment, amount: input.amount, nonce: input.nonce, ...encrypted, commitment };
}

function compactMembership(proof) {
  return {
    depth: String(proof.proofDepth),
    index: String(proof.proofIndex),
    siblings: [...proof.siblings.map(String), ...Array(32 - proof.siblings.length).fill("0")],
  };
}

function syntheticFullMerklePath(leaf, depth, index, siblingSeed) {
  let root = BigInt(leaf);
  const siblings = [];
  for (let level = 0; level < depth; level += 1) {
    const sibling = BigInt(siblingSeed + level);
    siblings.push(sibling.toString());
    root =
      ((index >> BigInt(level)) & 1n) === 1n
        ? poseidon2([sibling, root])
        : poseidon2([root, sibling]);
  }
  return { root, siblings, index: index.toString(), depth: depth.toString() };
}

function valueCircuitAction(action, witness) {
  return (action === "privateTransfer" || action === "unshield") &&
    witness.inputEnabled?.length === 4
    ? `${action}4`
    : action;
}

async function prove(action, witness, expectedSignals) {
  action = valueCircuitAction(action, witness);
  if (
    action === "claim" &&
    Number(witness.endorsementDepth) <= 32 &&
    Number(witness.trustedDepth) <= 32
  ) {
    action = "claim32";
    witness = {
      ...witness,
      endorsementSiblings: witness.endorsementSiblings.slice(0, 32),
      trustedSiblings: witness.trustedSiblings.slice(0, 32),
    };
  }
  const files = circuitFiles(action);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-shielded-e2e-"));
  const inputPath = path.join(temporary, "input.json");
  const proofPath = path.join(temporary, "proof.json");
  const publicPath = path.join(temporary, "public.json");
  const cli = path.join(ROOT, "node_modules", "snarkjs", "build", "cli.cjs");
  const runSnarkjs = (args) =>
    execFileSync(process.execPath, [cli, ...args], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    });
  try {
    fs.writeFileSync(inputPath, JSON.stringify(witness));
    runSnarkjs(["groth16", "fullprove", inputPath, files.wasm, files.zkey, proofPath, publicPath]);
    const publicSignals = JSON.parse(fs.readFileSync(publicPath, "utf8"));
    assert.deepEqual(
      publicSignals.map(BigInt),
      expectedSignals,
      `${action} circuit signal order drifted`,
    );
    assert.match(
      runSnarkjs(["groth16", "verify", files.vkey, publicPath, proofPath]),
      /OK!/u,
      `${action} proof did not verify with its current public verification key`,
    );
    const proof = JSON.parse(fs.readFileSync(proofPath, "utf8"));
    return encodeGroth16AbcProofData(normalizeGroth16Proof(proof));
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

function assertInvalidCircuitWitness(action, witness, expectedFailure) {
  action = valueCircuitAction(action, witness);
  const files = circuitFiles(action);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-shielded-invalid-"));
  const inputPath = path.join(temporary, "input.json");
  const witnessPath = path.join(temporary, "witness.wtns");
  const cli = path.join(ROOT, "node_modules", "snarkjs", "build", "cli.cjs");
  try {
    fs.writeFileSync(inputPath, JSON.stringify(witness));
    const result = spawnSync(
      process.execPath,
      [cli, "wtns", "calculate", files.wasm, inputPath, witnessPath],
      { cwd: ROOT, encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
    );
    assert.notEqual(result.status, 0, `${action} unexpectedly accepted an invalid witness`);
    assert.match(`${result.stdout}${result.stderr}`, expectedFailure);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

describe("Shielded pool real Groth16 current public artifact integration", function () {
  this.timeout(1_200_000);

  for (const assetKind of ["erc20", "native"]) {
    it(`pays both heirs for the same period and rejects a second claim after refill (${assetKind})`, async function () {
      const actions = ["shield", "fund", "claim", "unshield"];
      const artifacts = checkedCurrentArtifacts(actions);
      if (artifacts.missing) this.skip();
      const [depositor, recipient] = await hre.ethers.getSigners();
      const generated = await deployCurrentGeneratedVerifiers(actions, depositor);
      const adapter = await deployShieldedPoolVerifierAdapter(hre, generated);
      const token = await hre.ethers.deployContract("ShieldedPoolTokenMock");
      const lineage = await hre.ethers.deployContract("ShieldedPoolLineageMock");
      const poseidon = await hre.ethers.deployContract("PoseidonT3");
      await Promise.all([token, lineage, poseidon].map((c) => c.waitForDeployment()));
      const native = assetKind === "native";
      const Pool = await hre.ethers.getContractFactory(
        native ? "ShieldedNativePool" : "ShieldedErc20Pool",
        {
          libraries: { PoseidonT3: await poseidon.getAddress() },
        },
      );
      const receive = await deployMockReceiveAuthorization(hre);
      const pool = await Pool.deploy(
        ...(native ? [] : [await token.getAddress()]),
        await lineage.getAddress(),
        await adapter.getAddress(),
        ...receive.constructorArgs,
      );
      await pool.waitForDeployment();
      const poolAddress = await pool.getAddress();
      const chainId = (await hre.ethers.provider.getNetwork()).chainId;
      const heirNames = ["First Heir", "Second Heir"];
      const [claimant, sibling] = heirNames.map((_, heirIndex) =>
        buildShieldedClaimFixture({
          lineage: buildLineageFixture({ heirNames, heirIndex }).witness,
          chainId,
          poolAddress,
          periodDays: PERIOD_DAYS,
          budgetKind: 1,
          claimCount: 1,
        }),
      );
      const fixture = buildShieldedFundingFixtures({
        lineage: claimant.witness,
        chainId,
        poolAddress,
        periodDays: PERIOD_DAYS,
        budgetKind: 1,
      });
      const donorSecret = BigInt(fixture.initial.donorOwnerSecret);
      const donorIkm = hre.ethers.getBytes(hre.ethers.zeroPadValue("0x9876", 32));
      const donorView = await deriveShieldedViewPublicKey(donorIkm);
      const keys = deriveShieldedHeirKeyMaterial(claimant.witness.derivedSecretField);
      const heirView = await deriveShieldedViewPublicKey(keys.hpkeIkm);
      const donorContext = {
        ownerSecret: donorSecret,
        viewingKey: donorView,
        chainId,
        poolAddress,
      };
      const heirContext = {
        ownerSecret: keys.ownerSecret,
        ownerCommitment: keys.ownerCommitment,
        viewingKey: heirView,
        chainId,
        poolAddress,
      };
      let donor = await encryptValueNote({ ...donorContext, amount: 1000n, nonce: 101n });
      const dummy = await encryptValueNote({ ...donorContext, amount: 0n, nonce: 102n });
      const shieldData = {
        ...zeroData(),
        outputCommitments: [donor.commitment, dummy.commitment],
        outputCiphertexts: [donor.ciphertextHex, dummy.ciphertextHex],
      };
      const shieldInputs = buildShieldedPoolPublicInputs({
        action: 0,
        chainId,
        poolAddress,
        ...shieldData,
        amount: 1000n,
      });
      const shieldProof = await prove(
        "shield",
        {
          ...shieldInputs.witness,
          ownerSecret: String(donorSecret),
          outputAmounts: ["1000", "0"],
          outputNonces: ["101", "102"],
        },
        shieldInputs.signals,
      );
      if (!native) {
        await token.mint(depositor.address, 1000n);
        await token.approve(poolAddress, 1000n);
      }
      await pool.shield(1000n, shieldData, shieldProof, native ? { value: 1000n } : {});
      await lineage.setRoot(0, claimant.witness.endorsementRoot);
      await lineage.setRoot(1, claimant.witness.trustedRoot);
      const asOf = BigInt((await hre.ethers.provider.getBlock("latest")).timestamp);
      const eligibleFrom = asOf + 7200n;
      const common = {
        rootIdentityCommitment: fixture.rootIdentityCommitment,
        rootVersionIndex: BigInt(fixture.initial.rootVersionIndex),
        amountPerPeriod: 100n,
        periodDays: PERIOD_DAYS,
        eligibleFrom,
      };
      const opening = {
        policySalt: BigInt(fixture.initial.policySalt),
        allocationKeyCommitment: BigInt(fixture.initial.allocationKeyCommitment),
        enrollmentSalt: BigInt(fixture.initial.enrollmentSalt),
      };
      const policyCommitment = fixture.policy;
      const spend = (secret, note) =>
        computeShieldedSpendNullifier(
          { ownerSecret: secret, noteCommitment: note.commitment },
          { chainId, poolAddress, viewingKey: heirView },
        );
      const makeBudget = async (heir, kind, remaining, nonce, clear = false, budgetOrigin = "fund") => {
        const terms = { ...common, heirIdentityCommitment: heir.heirIdentityCommitment };
        const note =
          kind === 1
            ? {
                ...terms,
                binding: "identity",
                policyCommitment,
                enrollmentCommitment: computeShieldedEnrollmentCommitment(
                  { ...terms, ...opening, policyCommitment },
                  heirContext,
                ),
                remaining,
                nonce,
              }
            : {
                ...terms,
                ...opening,
                heirOwnerCommitment: keys.ownerCommitment,
                budgetOrigin,
                remaining,
                nonce,
              };
        const encoded = clear
          ? (() => {
              const ciphertext = encodePublicShieldedBudgetEnvelope(note, {
                chainId,
                poolAddress,
                viewingKey: heirView,
              });
              const ciphertextHex = hre.ethers.hexlify(ciphertext);
              return {
                ciphertext,
                ciphertextHex,
                ciphertextHashField: BigInt(hre.ethers.keccak256(ciphertextHex)) % FIELD,
              };
            })()
          : await encryptPayloadNote(
              heirContext,
              encodeShieldedBudgetNotePayload(note, { chainId, poolAddress, viewingKey: heirView }),
            );
        const commitments = getShieldedBudgetCommitments(note, {
          chainId,
          poolAddress,
          viewingKey: heirView,
        });
        const hash =
          kind === 1
            ? computeShieldedIdentityBudgetNoteCommitment
            : computeShieldedBudgetNoteCommitment;
        const commitment = hash(
          {
            ...note,
            ...commitments,
            ciphertextHashField: encoded.ciphertextHashField,
          },
          { chainId, poolAddress, viewingKey: heirView },
        );
        return { heir, kind, note, ...encoded, commitment };
      };
      let donorLeaf = 0;
      const fund = async (heir, kind, periods, nonce, template) => {
        const budget = await makeBudget(heir, kind, BigInt(periods) * 100n, nonce, kind === 1);
        const change = await encryptValueNote({
          ...donorContext,
          amount: donor.amount - BigInt(periods) * 100n,
          nonce: nonce + 1n,
        });
        const root = (await pool.noteShard(0)).root;
        const membership = compactMembership(await pool.getNoteMerkleProof(0, donorLeaf));
        const templatePath = template
          ? compactMembership(await pool.getNoteMerkleProof(0, template.leaf))
          : null;
        const base = buildShieldedFundingFixtures({
          lineage: heir.witness,
          chainId,
          poolAddress,
          periodDays: PERIOD_DAYS,
          budgetKind: kind,
          oldBudgetKind: template?.kind ?? kind,
          viewingKey: heirView,
          oldBudgetOrigin: template?.note.budgetOrigin ?? "fund",
        });
        const data = {
          ...zeroData(),
          fundMode: template ? 1n : 0n,
          budgetKind: BigInt(kind),
          inputRoots: [root, root],
          inputNullifiers: [
            spend(donorSecret, donor),
            template
              ? computeShieldedBudgetUseNullifier(
                  {
                    policySalt: opening.policySalt,
                    budgetNoteCommitment: template.commitment,
                    useNonce: nonce + 2n,
                  },
                  { chainId, poolAddress, viewingKey: heirView },
                )
              : BigInt(base.initial.inputNullifiers[1]),
          ],
          outputCommitments: [budget.commitment, change.commitment],
          outputCiphertexts: [budget.ciphertextHex, change.ciphertextHex],
          relation0: BigInt(heir.witness.endorsementRoot),
          relation1: BigInt(heir.witness.trustedRoot),
          asOf: template ? BigInt((await hre.ethers.provider.getBlock("latest")).timestamp) : asOf,
          lineageCheckpointId: await lineage.currentCheckpointId(),
        };
        const receive = await prepareFundReceive(
          pool,
          data,
          template ? base.continuation : base.initial,
        );
        const inputs = buildShieldedPoolPublicInputs({ action: 1, chainId, poolAddress, ...data });
        assert.equal(inputs.signals.length, 26);
        const witness = {
          ...(template ? base.continuation : base.initial),
          ...receive,
          ...inputs.witness,
          donorAmount: String(donor.amount),
          donorNonce: String(donor.nonce),
          donorCiphertextHash: String(donor.ciphertextHashField),
          donorDepth: membership.depth,
          donorIndex: membership.index,
          donorSiblings: membership.siblings,
          eligibleFrom: String(eligibleFrom),
          budgetPeriods: String(periods),
          budgetNonce: String(nonce),
          changeNonce: String(nonce + 1n),
          ...(template
            ? {
                oldBudgetRemainingPeriods: String(template.note.remaining / 100n),
                oldBudgetNonce: String(template.note.nonce),
                oldBudgetCiphertextHash: String(template.ciphertextHashField),
                oldBudgetDepth: templatePath.depth,
                oldBudgetIndex: templatePath.index,
                oldBudgetSiblings: templatePath.siblings,
                budgetUseNonce: String(nonce + 2n),
              }
            : {}),
        };
        const proof = await prove("fund", witness, inputs.signals);
        const leaf = Number((await pool.noteShard(0)).size);
        await pool.fund(data, proof);
        donor = change;
        donorLeaf = leaf + 1;
        expect(await pool.totalShielded()).to.equal(1000n);
        expect(
          await (native
            ? hre.ethers.provider.getBalance(poolAddress)
            : token.balanceOf(poolAddress)),
        ).to.equal(1000n);
        return { ...budget, leaf };
      };
      const initial = await fund(claimant, 1, 4, 107n);
      const secondPublic = await fund(claimant, 1, 1, 117n, initial);
      const siblingBudget = await fund(sibling, 1, 1, 127n);
      const makeClaim = async (first, nonce) => {
        const { heir } = first;
        const remainderKind = first.kind;
        const remainder = await makeBudget(
          heir,
          remainderKind,
          first.note.remaining - 100n,
          nonce,
          false,
          "claim",
        );
        const payout = await encryptValueNote({ ...heirContext, amount: 100n, nonce: nonce + 1n });
        const root = (await pool.noteShard(0)).root;
        const firstPath = compactMembership(await pool.getNoteMerkleProof(0, first.leaf));
        const data = {
          ...zeroData(),
          inputShardIds: [0n],
          inputRoots: [root],
          inputNullifiers: [spend(keys.ownerSecret, first)],
          periodNullifiers: Array.from({ length: 3 }, (_, slot) =>
            slot === 0
              ? computeShieldedPeriodNullifier(
                  {
                    derivedSecretField: heir.witness.derivedSecretField,
                    heirIdentityCommitment: heir.heirIdentityCommitment,
                    policyCommitment,
                    periodIndex: 0,
                  },
                  { chainId, poolAddress, viewingKey: heirView },
                )
              : computeShieldedDummyPeriodNullifier(
                  {
                    ownerSecret: keys.ownerSecret,
                    budgetNoteCommitment: first.commitment,
                    slotIndex: slot,
                  },
                  { chainId, poolAddress, viewingKey: heirView },
                ),
          ),
          outputCommitments: [remainder.commitment, payout.commitment],
          outputCiphertexts: [remainder.ciphertextHex, payout.ciphertextHex],
          relation0: BigInt(heir.witness.endorsementRoot),
          relation1: BigInt(heir.witness.trustedRoot),
          asOf: eligibleFrom + PERIOD,
          lineageCheckpointId: await lineage.currentCheckpointId(),
        };
        const inputs = buildShieldedPoolPublicInputs({ action: 2, chainId, poolAddress, ...data });
        assert.equal(inputs.signals.length, 14);
        const base = buildShieldedClaimFixture({
          lineage: heir.witness,
          chainId,
          poolAddress,
          periodDays: PERIOD_DAYS,
          budgetKind: first.kind,
          viewingKey: heirView,
          budgetOrigin: first.note.budgetOrigin ?? "fund",
          claimCount: 1,
          remainingPeriods: Number(first.note.remaining / 100n),
        });
        const witness = {
          ...base.witness,
          ...inputs.witness,
          policyCommitmentInput: String(policyCommitment),
          enrollmentCommitmentInput: String(
            getShieldedBudgetCommitments(first.note, heirContext).enrollmentCommitment,
          ),
          eligibleFrom: String(eligibleFrom),
          budgetNonce: String(first.note.nonce),
          budgetCiphertextHash: String(first.ciphertextHashField),
          noteDepth: firstPath.depth,
          noteIndex: firstPath.index,
          noteSiblings: firstPath.siblings,
          newBudgetNonce: String(nonce),
          payoutNonce: String(nonce + 1n),
        };
        return { data, inputs, witness, remainder, payout };
      };
      const snapshot = await hre.networkHelpers.takeSnapshot();
      const pure = await makeClaim(initial, 207n);
      const pureProof = await prove("claim", pure.witness, pure.inputs.signals);
      assert.equal(pure.witness.policySalt, "0");
      assertInvalidCircuitWitness(
        "claim",
        {
          ...pure.witness,
          derivedSecretField: String(BigInt(pure.witness.derivedSecretField) + 1n),
        },
        /Assert Failed/u,
      );
      assertInvalidCircuitWitness("claim", { ...pure.witness, policySalt: "1" }, /Assert Failed/u);
      await hre.networkHelpers.time.increaseTo(Number(pure.data.asOf));
      await pool.claim(pure.data, pureProof);
      const recovered = await decryptShieldedNote({
        ciphertext: pure.remainder.ciphertext,
        hpkeIkm: keys.hpkeIkm,
        chainId,
        poolAddress,
      });
      expect(
        verifyShieldedNotePayload(
          {
            payload: recovered,
            ciphertext: pure.remainder.ciphertext,
            noteCommitment: pure.remainder.commitment,
          },
          { chainId, poolAddress, viewingKey: heirView },
        ).note.binding,
      ).to.equal("identity");
      const repeated = await makeClaim(secondPublic, 217n);
      const repeatedProof = await prove("claim", repeated.witness, repeated.inputs.signals);
      await expect(pool.claim(repeated.data, repeatedProof)).to.be.revertedWithCustomError(
        pool,
        "NullifierAlreadySpent",
      );
      // A publicly funded budget's payout has the same secret-owner authorization as every VALUE.
      const payoutLeaf = Number((await pool.noteShard(0)).size) - 1;
      const payoutPath = compactMembership(await pool.getNoteMerkleProof(0, payoutLeaf));
      const root = (await pool.noteShard(0)).root;
      const exitChange = await encryptValueNote({ ...heirContext, amount: 0n, nonce: 307n });
      const exitDummy = await encryptValueNote({ ...heirContext, amount: 0n, nonce: 308n });
      const exitSpend = valueSpendInputs({
        notes: [pure.payout],
        ownerSecrets: [keys.ownerSecret],
        memberships: [payoutPath],
        roots: [root],
        chainId,
        poolAddress,
      });
      const exitData = {
        ...zeroData(),
        ...exitSpend.data,
        outputCommitments: [exitChange.commitment, exitDummy.commitment],
        outputCiphertexts: [exitChange.ciphertextHex, exitDummy.ciphertextHex],
      };
      const exitInputs = buildShieldedPoolPublicInputs({
        action: 4,
        chainId,
        poolAddress,
        ...exitData,
        amount: 100n,
        recipient: recipient.address,
      });
      const exitProof = await prove(
        "unshield",
        {
          ...exitInputs.witness,
          ...exitSpend.witness,
          changeAmount: "0",
          changeNonce: "307",
          dummyNonce: "308",
        },
        exitInputs.signals,
      );
      const recipientBefore = native
        ? await hre.ethers.provider.getBalance(recipient.address)
        : await token.balanceOf(recipient.address);
      // A relayer cannot redirect the payment or increase its value with the same proof.
      await expect(
        pool.unshield(depositor.address, 100n, exitData, exitProof),
      ).to.be.revertedWithCustomError(pool, "InvalidZKProof");
      await expect(
        pool.unshield(recipient.address, 101n, exitData, exitProof),
      ).to.be.revertedWithCustomError(pool, "InvalidZKProof");
      expect(await pool.totalShielded()).to.equal(1000n);
      await pool.unshield(recipient.address, 100n, exitData, exitProof);
      const recipientAfter = native
        ? await hre.ethers.provider.getBalance(recipient.address)
        : await token.balanceOf(recipient.address);
      expect(recipientAfter - recipientBefore).to.equal(100n);
      expect(await pool.totalShielded()).to.equal(900n);

      const siblingClaim = await makeClaim(siblingBudget, 227n);
      assert.equal(sibling.witness.derivedSecretField, claimant.witness.derivedSecretField);
      assert.notEqual(sibling.heirIdentityCommitment, claimant.heirIdentityCommitment);
      assert.equal(siblingClaim.witness.policyCommitmentInput, pure.witness.policyCommitmentInput);
      assert.equal(siblingClaim.witness.periodIndices[0], pure.witness.periodIndices[0]);
      assert.notEqual(siblingClaim.data.periodNullifiers[0], pure.data.periodNullifiers[0]);
      const siblingProof = await prove("claim", siblingClaim.witness, siblingClaim.inputs.signals);
      await pool.claim(siblingClaim.data, siblingProof);
      expect(await pool.nullifierSpent(siblingClaim.data.periodNullifiers[0])).to.equal(true);
      await snapshot.restore();
      // A second budget input is rejected even if both notes are otherwise compatible.
      const secondInput = {
        ...pure.data,
        inputShardIds: [0n, 0n],
        inputRoots: [pure.data.inputRoots[0], pure.data.inputRoots[0]],
        inputNullifiers: [spend(keys.ownerSecret, initial), spend(keys.ownerSecret, secondPublic)],
      };
      await expect(pool.claim(secondInput, pureProof)).to.be.revertedWithCustomError(
        pool,
        "InvalidActionData",
      );
      expect(await pool.totalShielded()).to.equal(1000n);
    });
  }

  it("proves full 64-level Fund qualification and 32-level note paths in both modes", async function () {
    const artifacts = checkedCurrentArtifacts(["fund"]);
    if (artifacts.missing) this.skip();
    const [signer] = await hre.ethers.getSigners();
    const generated = await deployCurrentGeneratedVerifiers(["fund"], signer);
    const adapter = await deployUnifiedVerifierAdapter(hre, generated);
    const { initial, continuation, rootIdentityCommitment } = buildShieldedFundingFixtures({
      periodDays: PERIOD_DAYS,
    });
    const donor = syntheticFullMerklePath(initial.inputRoots[0], 32, (1n << 31n) | 5n, 4100);
    for (const witness of [initial, continuation]) {
      witness.donorDepth = donor.depth;
      witness.donorIndex = donor.index;
      witness.donorSiblings = donor.siblings;
      witness.inputRoots[0] = String(donor.root);
    }
    initial.inputRoots[1] = String(donor.root);
    const endorser = hre.ethers.toBeHex(BigInt(initial.endorser), 20);
    const parentsDigest = computeLineageParentsDigest({
      fatherIdentityCommitment: initial.fatherIdentityCommitment,
      motherIdentityCommitment: initial.motherIdentityCommitment,
    });
    const endorsementLeaf = computeLineageEndorsementLeaf({
      identityCommitment: initial.heirIdentityCommitment,
      parentsDigest,
      versionIndex: initial.heirVersionIndex,
      endorser,
      writtenAt: initial.writtenAt,
    });
    const trustedLeaf = computeLineageTrustedLeaf({
      rootIdentityCommitment,
      rootVersionIndex: initial.rootVersionIndex,
      account: endorser,
    });
    const endorsement = syntheticFullMerklePath(endorsementLeaf, 64, (1n << 63n) | 7n, 4200);
    const trusted = syntheticFullMerklePath(trustedLeaf, 64, (1n << 63n) | 3n, 4300);
    for (const [name, membership] of [
      ["endorsement", endorsement],
      ["trusted", trusted],
    ]) {
      for (const witness of [initial, continuation]) {
        witness[`${name}Root`] = String(membership.root);
        witness[`${name}Depth`] = membership.depth;
        witness[`${name}Index`] = membership.index;
        witness[`${name}Siblings`] = membership.siblings;
      }
    }
    const oldBudget = syntheticFullMerklePath(
      continuation.inputRoots[1],
      32,
      (1n << 31n) | 9n,
      4400,
    );
    continuation.oldBudgetDepth = oldBudget.depth;
    continuation.oldBudgetIndex = oldBudget.index;
    continuation.oldBudgetSiblings = oldBudget.siblings;
    continuation.inputRoots[1] = String(oldBudget.root);
    for (const witness of [initial, continuation]) {
      const signals = SHIELDED_POOL_PUBLIC_INPUTS[SHIELDED_POOL_ACTION.Fund].flatMap((name) =>
        [witness[name]].flat().map(BigInt),
      );
      const proof = await prove("fund", witness, signals);
      expect(await adapter.verifyProof(3, 1, proof, signals)).to.equal(true);
    }
    assertInvalidCircuitWitness("fund", { ...initial, endorsementDepth: "65" }, /Assert Failed/u);
    assertInvalidCircuitWitness(
      "fund",
      { ...continuation, oldBudgetDepth: "33" },
      /Assert Failed/u,
    );
  });

  it("proves one synthetic full 64/32 path and three periods with current public keys", async function () {
    const artifacts = checkedCurrentArtifacts(["claim"]);
    if (artifacts.missing) {
      console.log(
        `Skipping local full-path proof; run npm run zk:setup (${artifacts.missing.length} public artifacts absent)`,
      );
      this.skip();
    }
    const { witness, inputBudget, heirIdentityCommitment } = buildShieldedClaimFixture({
      periodDays: PERIOD_DAYS,
      claimCount: 3,
      remainingPeriods: 12,
    });
    const note = syntheticFullMerklePath(inputBudget, 32, (1n << 31n) | 5n, 1100);
    witness.noteDepth = note.depth;
    witness.noteIndex = note.index;
    witness.noteSiblings = note.siblings;
    witness.inputRoots = [note.root.toString()];

    const endorser = hre.ethers.toBeHex(BigInt(witness.endorser), 20);
    const parentsDigest = computeLineageParentsDigest({
      fatherIdentityCommitment: witness.fatherIdentityCommitment,
      motherIdentityCommitment: witness.motherIdentityCommitment,
    });
    const rootIdentityCommitment =
      witness.rootIsMother === "1"
        ? witness.motherIdentityCommitment
        : witness.fatherIdentityCommitment;
    const endorsementLeaf = computeLineageEndorsementLeaf({
      identityCommitment: heirIdentityCommitment,
      parentsDigest,
      versionIndex: witness.versionIndex,
      endorser,
      writtenAt: witness.writtenAt,
    });
    const trustedLeaf = computeLineageTrustedLeaf({
      rootIdentityCommitment,
      rootVersionIndex: witness.rootVersionIndex,
      account: endorser,
    });
    const endorsement = syntheticFullMerklePath(endorsementLeaf, 64, (1n << 63n) | 9n, 1200);
    const trusted = syntheticFullMerklePath(trustedLeaf, 64, (1n << 62n) | 7n, 1300);
    witness.endorsementDepth = endorsement.depth;
    witness.endorsementIndex = endorsement.index;
    witness.endorsementSiblings = endorsement.siblings;
    witness.endorsementRoot = endorsement.root.toString();
    witness.trustedDepth = trusted.depth;
    witness.trustedIndex = trusted.index;
    witness.trustedSiblings = trusted.siblings;
    witness.trustedRoot = trusted.root.toString();

    const start = performance.now();
    const proof = await prove("claim", witness, claimSignalsOf(witness));
    const nodeProofMs = Math.ceil(performance.now() - start);
    assert.ok(proof.length > 2);
    const [signer] = await hre.ethers.getSigners();
    const verifiers = await deployCurrentGeneratedVerifiers(["claim"], signer);
    const adapter = await deployUnifiedVerifierAdapter(hre, verifiers);
    const [rawA, rawB, rawC] = hre.ethers.AbiCoder.defaultAbiCoder().decode(
      ["uint256[2]", "uint256[2][2]", "uint256[2]"],
      proof,
    );
    const a = [...rawA],
      b = rawB.map((row) => [...row]),
      c = [...rawC];
    expect(await verifiers.claim32.verifyProof(a, b, c, claimSignalsOf(witness))).to.equal(false);
    expect(await adapter.verifyProof(4, 1, proof, claimSignalsOf(witness))).to.equal(true);
    const tampered = claimSignalsOf(witness);
    tampered[12] += 1n;
    expect(await adapter.verifyProof(4, 1, proof, tampered)).to.equal(false);

    if (process.env.SHIELDED_FULL_DEPTH_PROOF_REPORT === "1") {
      console.log(
        JSON.stringify({
          type: "shielded-local-synthetic-full-path-proof",
          releaseEvidence: false,
          proofEnvironment: "Node.js, not a target browser",
          lineageDepth: 64,
          noteDepth: 32,
          claimedPeriods: 3,
          nodeProofMs,
        }),
      );
    }
  });

  it("uses real shield and unshield proofs through Solidity verifiers and the pool", async function () {
    const artifacts = checkedCurrentArtifacts(["shield", "unshield", "privateTransfer"]);
    if (artifacts.missing) {
      console.log(
        `Skipping local real proof test; run npm run zk:setup (${artifacts.missing.length} public artifacts absent)`,
      );
      this.skip();
    }

    const [depositor, recipient] = await hre.ethers.getSigners();
    const generated = await deployCurrentGeneratedVerifiers(
      ["shield", "unshield", "privateTransfer"],
      depositor,
    );
    const adapter = await deployShieldedPoolVerifierAdapter(hre, generated);
    const token = await hre.ethers.deployContract("ShieldedPoolTokenMock");
    const lineage = await hre.ethers.deployContract("ShieldedPoolLineageMock");
    const poseidon = await hre.ethers.deployContract("PoseidonT3");
    await Promise.all(
      [adapter, token, lineage, poseidon].map((contract) => contract.waitForDeployment()),
    );
    const Pool = await hre.ethers.getContractFactory("ShieldedErc20Pool", {
      libraries: { PoseidonT3: await poseidon.getAddress() },
    });
    const receive = await deployMockReceiveAuthorization(hre);
    const pool = await Pool.deploy(
      await token.getAddress(),
      await lineage.getAddress(),
      await adapter.getAddress(),
      ...receive.constructorArgs,
    );
    await pool.waitForDeployment();
    const poolAddress = await pool.getAddress();
    const chainId = (await hre.ethers.provider.getNetwork()).chainId;
    const ownerSecret = 424242n;
    const hpkeIkm = hre.ethers.getBytes(hre.ethers.zeroPadValue("0x1234", 32));
    const viewingKey = await deriveShieldedViewPublicKey(hpkeIkm);
    const noteInput = { ownerSecret, viewingKey, chainId, poolAddress };
    const initialNotes = await Promise.all([
      encryptValueNote({ ...noteInput, amount: 100n, nonce: 11n }),
      encryptValueNote({ ...noteInput, amount: 0n, nonce: 12n }),
    ]);
    const shieldData = {
      ...zeroData(),
      outputCommitments: initialNotes.map((note) => note.commitment),
      outputCiphertexts: initialNotes.map((note) => note.ciphertextHex),
    };
    const { signals: shieldSignals, witness: shieldPublicInputs } = buildShieldedPoolPublicInputs({
      action: 0,
      chainId,
      poolAddress,
      ...shieldData,
      amount: 100n,
    });
    const shieldProof = await prove(
      "shield",
      {
        ...shieldPublicInputs,
        ownerSecret: String(ownerSecret),
        outputAmounts: ["100", "0"],
        outputNonces: ["11", "12"],
      },
      shieldSignals,
    );
    expect(await adapter.verifyProof(2, 1, shieldProof, shieldSignals)).to.equal(true);
    // A proof can only reach the verifier route with its own public-signal count.
    await expect(
      adapter.verifyProof(6, 1, shieldProof, shieldSignals),
    ).to.be.revertedWithCustomError(adapter, "MalformedProofData");
    await token.mint(depositor.address, 100n);
    await token.approve(poolAddress, 100n);
    await expect(pool.shield(101n, shieldData, shieldProof)).to.be.revertedWithCustomError(
      pool,
      "InvalidZKProof",
    );
    const originalLastByte = Number.parseInt(shieldData.outputCiphertexts[0].slice(-2), 16);
    const alteredCiphertext = `${shieldData.outputCiphertexts[0].slice(0, -2)}${(
      originalLastByte ^ 1
    )
      .toString(16)
      .padStart(2, "0")}`;
    await expect(
      pool.shield(
        100n,
        { ...shieldData, outputCiphertexts: [alteredCiphertext, shieldData.outputCiphertexts[1]] },
        shieldProof,
      ),
    ).to.be.revertedWithCustomError(pool, "InvalidZKProof");
    const shieldReceipt = await (await pool.shield(100n, shieldData, shieldProof)).wait();
    expect(await pool.totalShielded()).to.equal(100n);
    expect(await token.balanceOf(poolAddress)).to.equal(100n);
    const recovered = await decryptShieldedNote({
      ciphertext: initialNotes[0].ciphertext,
      hpkeIkm,
      chainId,
      poolAddress,
    });
    expect(
      verifyShieldedNotePayload(
        {
          payload: recovered,
          ciphertext: initialNotes[0].ciphertext,
          noteCommitment: initialNotes[0].commitment,
        },
        { chainId, poolAddress },
      ).note.amount,
    ).to.equal(100n);

    const root = (await pool.noteShard(0)).root;
    const pathProof = await pool.getNoteMerkleProof(0, 0);
    expect(pathProof.proofDepth).to.equal(1n);
    const spendNullifier = computeShieldedSpendNullifier(
      {
        ownerSecret,
        noteCommitment: initialNotes[0].commitment,
      },
      { chainId, poolAddress },
    );
    const dummyNullifier = computeShieldedDummyInputNullifier(
      {
        ownerSecret,
        noteCommitment: initialNotes[0].commitment,
      },
      { chainId, poolAddress },
    );
    const changeNotes = await Promise.all([
      encryptValueNote({ ...noteInput, amount: 70n, nonce: 13n }),
      encryptValueNote({ ...noteInput, amount: 0n, nonce: 14n }),
    ]);
    const unshieldSpend = valueSpendInputs({
      notes: [initialNotes[0]],
      ownerSecrets: [ownerSecret],
      memberships: [compactMembership(pathProof)],
      roots: [root],
      chainId,
      poolAddress,
    });
    const unshieldData = {
      ...zeroData(),
      ...unshieldSpend.data,
      outputCommitments: changeNotes.map((note) => note.commitment),
      outputCiphertexts: changeNotes.map((note) => note.ciphertextHex),
    };
    const { signals: unshieldSignals, witness: unshieldPublicInputs } =
      buildShieldedPoolPublicInputs({
        action: 4,
        chainId,
        poolAddress,
        ...unshieldData,
        amount: 30n,
        recipient: recipient.address,
      });
    const unshieldProof = await prove(
      "unshield",
      {
        ...unshieldPublicInputs,
        ...unshieldSpend.witness,
        changeAmount: "70",
        changeNonce: "13",
        dummyNonce: "14",
      },
      unshieldSignals,
    );
    expect(unshieldSignals).to.have.length(10);
    expect(await adapter.verifyProof(6, 1, unshieldProof, unshieldSignals)).to.equal(true);
    expect(await adapter.verifyProof(6, 1, unshieldProof, Array(16).fill(0n))).to.equal(false);
    // Transfer and withdrawal now have the same signal count; their distinct verification
    // keys still reject a proof from the other route.
    expect(await adapter.verifyProof(5, 1, unshieldProof, unshieldSignals)).to.equal(false);
    await expect(
      pool.unshield(depositor.address, 30n, unshieldData, unshieldProof),
    ).to.be.revertedWithCustomError(pool, "InvalidZKProof");
    const unshieldReceipt = await (
      await pool.unshield(recipient.address, 30n, unshieldData, unshieldProof)
    ).wait();
    expect(await token.balanceOf(recipient.address)).to.equal(30n);
    expect(await token.balanceOf(poolAddress)).to.equal(70n);
    expect(await pool.totalShielded()).to.equal(70n);
    expect(await pool.nullifierSpent(spendNullifier)).to.equal(true);
    expect(await pool.nullifierSpent(dummyNullifier)).to.equal(false);
    await expect(
      pool.unshield(recipient.address, 30n, unshieldData, unshieldProof),
    ).to.be.revertedWithCustomError(pool, "NullifierAlreadySpent");
    console.log(
      `local Hardhat gas (not release evidence): shield=${shieldReceipt.gasUsed} unshield=${unshieldReceipt.gasUsed}`,
    );
  });

  it("funds initial and historical enrollments and claims one budget with real proofs", async function () {
    const actions = ["shield", "fund", "claim"];
    const artifacts = checkedCurrentArtifacts(actions);
    if (artifacts.missing) {
      console.log(
        `Skipping local fund/claim proof test; run npm run zk:setup (${artifacts.missing.length} public artifacts absent)`,
      );
      this.skip();
    }

    const [depositor] = await hre.ethers.getSigners();
    const generated = await deployCurrentGeneratedVerifiers(actions, depositor);
    const adapter = await deployShieldedPoolVerifierAdapter(hre, generated);
    const token = await hre.ethers.deployContract("ShieldedPoolTokenMock");
    const lineage = await hre.ethers.deployContract("ShieldedPoolLineageMock");
    const poseidon = await hre.ethers.deployContract("PoseidonT3");
    await Promise.all(
      [adapter, token, lineage, poseidon].map((contract) => contract.waitForDeployment()),
    );
    const Pool = await hre.ethers.getContractFactory("ShieldedErc20Pool", {
      libraries: { PoseidonT3: await poseidon.getAddress() },
    });
    const receive = await deployMockReceiveAuthorization(hre);
    const pool = await Pool.deploy(
      await token.getAddress(),
      await lineage.getAddress(),
      await adapter.getAddress(),
      ...receive.constructorArgs,
    );
    await pool.waitForDeployment();
    const poolAddress = await pool.getAddress();
    const chainId = (await hre.ethers.provider.getNetwork()).chainId;
    const donorOwnerSecret = 424242n;
    const donorIkm = hre.ethers.getBytes(hre.ethers.zeroPadValue("0x1234", 32));
    const donorViewingKey = await deriveShieldedViewPublicKey(donorIkm);
    const donorNoteInput = {
      ownerSecret: donorOwnerSecret,
      viewingKey: donorViewingKey,
      chainId,
      poolAddress,
    };

    // Real Shield creates a two-leaf tree, allowing its value note to be spent
    // without exposing a unique one-leaf root in the next public transaction.
    const firstDonorNote = await encryptValueNote({
      ...donorNoteInput,
      amount: 2000n,
      nonce: 101n,
    });
    const firstDummyNote = await encryptValueNote({
      ...donorNoteInput,
      amount: 0n,
      nonce: 102n,
    });
    const shieldData = {
      ...zeroData(),
      outputCommitments: [firstDonorNote.commitment, firstDummyNote.commitment],
      outputCiphertexts: [firstDonorNote.ciphertextHex, firstDummyNote.ciphertextHex],
    };
    const { signals: shieldSignals, witness: shieldPublicInputs } = buildShieldedPoolPublicInputs({
      action: 0,
      chainId,
      poolAddress,
      ...shieldData,
      amount: 2000n,
    });
    const shieldProof = await prove(
      "shield",
      {
        ...shieldPublicInputs,
        ownerSecret: String(donorOwnerSecret),
        outputAmounts: ["2000", "0"],
        outputNonces: ["101", "102"],
      },
      shieldSignals,
    );
    await token.mint(depositor.address, 2000n);
    await token.approve(poolAddress, 2000n);
    await (await pool.shield(2000n, shieldData, shieldProof)).wait();

    const fundingFixture = buildShieldedFundingFixtures({
      chainId,
      poolAddress,
      periodDays: PERIOD_DAYS,
      donorAmount: 2000n,
    });
    const allocationWitness = fundingFixture.initial;
    const claimFixture = buildShieldedClaimFixture({
      chainId,
      poolAddress,
      periodDays: PERIOD_DAYS,
      claimCount: 3,
      remainingPeriods: 12,
    });
    const heirKeys = deriveShieldedHeirKeyMaterial(claimFixture.witness.derivedSecretField);
    assert.equal(heirKeys.ownerCommitment, BigInt(allocationWitness.heirOwnerCommitment));
    const heirViewingKey = await deriveShieldedViewPublicKey(heirKeys.hpkeIkm);
    const heirViewLimbs = splitShieldedViewPublicKey(heirViewingKey);
    const receiverWitness = {
      heirViewKeyLo: String(heirViewLimbs.viewKeyLo),
      heirViewKeyHi: String(heirViewLimbs.viewKeyHi),
    };
    const rootIdentityCommitment = fundingFixture.rootIdentityCommitment;
    const rootVersionIndex = BigInt(allocationWitness.rootVersionIndex);
    const rate = 100n;
    const policySalt = BigInt(allocationWitness.policySalt);
    const allocationKey = BigInt(allocationWitness.allocationKey);
    const allocationKeyCommitment = computeShieldedAllocationKeyCommitment(allocationKey, {
      chainId,
      poolAddress,
    });
    const policyCommitment = computeShieldedPolicyCommitment(
      {
        rootIdentityCommitment,
        rootVersionIndex,
        amountPerPeriod: rate,
        periodDays: PERIOD_DAYS,
        policySalt,
        allocationKeyCommitment,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const heirIdentityCommitment = BigInt(allocationWitness.heirIdentityCommitment);
    const heirOwnerCommitment = BigInt(allocationWitness.heirOwnerCommitment);
    const endorsementRoot = BigInt(claimFixture.witness.endorsementRoot);
    const trustedRoot = BigInt(claimFixture.witness.trustedRoot);
    await lineage.setRoot(0, endorsementRoot);
    await lineage.setRoot(1, trustedRoot);

    const asOf = BigInt((await hre.ethers.provider.getBlock("latest")).timestamp);
    const eligibleFrom = asOf + 7200n;
    const enrollmentSalt = BigInt(allocationWitness.enrollmentSalt);
    const enrollmentCommitment = computeShieldedEnrollmentCommitment(
      {
        policyCommitment,
        heirIdentityCommitment,
        eligibleFrom,
        enrollmentSalt,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const budgetNonce = 107n;
    const initialBudgetPayload = encodeShieldedBudgetNotePayload(
      {
        rootIdentityCommitment,
        rootVersionIndex,
        policySalt,
        allocationKeyCommitment,
        heirIdentityCommitment,
        eligibleFrom,
        enrollmentSalt,
        heirOwnerCommitment,
        amountPerPeriod: rate,
        periodDays: PERIOD_DAYS,
        remaining: 1200n,
        nonce: budgetNonce,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const encryptedBudget = await encryptPayloadNote(
      { viewingKey: heirViewingKey, chainId, poolAddress },
      initialBudgetPayload,
    );
    const budgetCommitment = computeShieldedBudgetNoteCommitment(
      {
        policyCommitment,
        enrollmentCommitment,
        heirOwnerCommitment,
        amountPerPeriod: rate,
        periodDays: PERIOD_DAYS,
        remaining: 1200n,
        nonce: budgetNonce,
        ciphertextHashField: encryptedBudget.ciphertextHashField,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const donorChange = await encryptValueNote({
      ...donorNoteInput,
      amount: 800n,
      nonce: 109n,
    });
    const preAllocationRoot = (await pool.noteShard(0)).root;
    const donorMembership = compactMembership(await pool.getNoteMerkleProof(0, 0));
    assert.equal(donorMembership.depth, "1");
    const allocationData = {
      ...zeroData(),
      inputRoots: [preAllocationRoot, preAllocationRoot],
      inputNullifiers: [
        computeShieldedSpendNullifier(
          {
            ownerSecret: donorOwnerSecret,
            noteCommitment: firstDonorNote.commitment,
          },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
        computeShieldedEnrollmentNullifier(
          {
            allocationKey,
            policyCommitment,
            heirIdentityCommitment,
          },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
      ],
      outputCommitments: [budgetCommitment, donorChange.commitment],
      outputCiphertexts: [encryptedBudget.ciphertextHex, donorChange.ciphertextHex],
      relation0: endorsementRoot,
      relation1: trustedRoot,
      asOf,
      lineageCheckpointId: await lineage.currentCheckpointId(),
    };
    const allocationReceive = await prepareFundReceive(pool, allocationData, {
      ...allocationWitness,
      ...receiverWitness,
    });
    const { signals: allocationSignals, witness: allocationPublicInputs } =
      buildShieldedPoolPublicInputs({
        action: 1,
        chainId,
        poolAddress,
        ...allocationData,
      });
    const realAllocationWitness = {
      ...allocationWitness,
      ...receiverWitness,
      ...allocationReceive,
      ...allocationPublicInputs,
      donorNonce: "101",
      donorCiphertextHash: String(firstDonorNote.ciphertextHashField),
      donorDepth: donorMembership.depth,
      donorIndex: donorMembership.index,
      donorSiblings: donorMembership.siblings,
      eligibleFrom: String(eligibleFrom),
      budgetPeriods: "12",
      budgetNonce: String(budgetNonce),
      changeNonce: "109",
    };
    const fundProof = await prove("fund", realAllocationWitness, allocationSignals);
    const initialAsContinuationSignals = [...allocationSignals];
    initialAsContinuationSignals[2] = 1n;
    expect(await adapter.verifyProof(3, 1, fundProof, initialAsContinuationSignals)).to.equal(
      false,
    );
    await lineage.setRoot(0, endorsementRoot + 1n);
    await pool.fund.staticCall(allocationData, fundProof);
    await expect(
      pool.fund(
        { ...allocationData, lineageCheckpointId: await lineage.currentCheckpointId() },
        fundProof,
      ),
    ).to.be.revertedWithCustomError(pool, "UnknownLineageRoot");
    await lineage.setRoot(0, endorsementRoot);
    const fundReceipt = await (await pool.fund(allocationData, fundProof)).wait();
    expect(await pool.nullifierSpent(allocationData.inputNullifiers[1])).to.equal(true);
    expect(await pool.totalShielded()).to.equal(2000n);
    expect(await token.balanceOf(poolAddress)).to.equal(2000n);

    // The old child budget is a read-only template: this action spends only
    // the donor's 800-value change note and creates a separate 300-value budget.
    const additionalFundingUseNonce = 114n;
    const additionalFundingBudgetNonce = 111n;
    const additionalFundingChangeNonce = 113n;
    const additionalFundingBudgetPayload = encodeShieldedBudgetNotePayload(
      {
        rootIdentityCommitment,
        rootVersionIndex,
        policySalt,
        allocationKeyCommitment,
        heirIdentityCommitment,
        eligibleFrom,
        enrollmentSalt,
        heirOwnerCommitment,
        amountPerPeriod: rate,
        periodDays: PERIOD_DAYS,
        remaining: 300n,
        nonce: additionalFundingBudgetNonce,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const encryptedAdditionalFundingBudget = await encryptPayloadNote(
      { viewingKey: heirViewingKey, chainId, poolAddress },
      additionalFundingBudgetPayload,
    );
    const additionalFundingBudgetCommitment = computeShieldedBudgetNoteCommitment(
      {
        policyCommitment,
        enrollmentCommitment,
        heirOwnerCommitment,
        amountPerPeriod: rate,
        periodDays: PERIOD_DAYS,
        remaining: 300n,
        nonce: additionalFundingBudgetNonce,
        ciphertextHashField: encryptedAdditionalFundingBudget.ciphertextHashField,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const additionalFundingDonorChange = await encryptValueNote({
      ...donorNoteInput,
      amount: 500n,
      nonce: additionalFundingChangeNonce,
    });
    const preAdditionalFundingRoot = (await pool.noteShard(0)).root;
    const additionalFundingDonorMembership = compactMembership(await pool.getNoteMerkleProof(0, 3));
    const additionalFundingBudgetMembership = compactMembership(
      await pool.getNoteMerkleProof(0, 2),
    );
    const additionalFundingData = {
      ...zeroData(),
      fundMode: 1n,
      relation0: endorsementRoot,
      relation1: trustedRoot,
      asOf: BigInt((await hre.ethers.provider.getBlock("latest")).timestamp),
      lineageCheckpointId: await lineage.currentCheckpointId(),
      inputRoots: [preAdditionalFundingRoot, preAdditionalFundingRoot],
      inputNullifiers: [
        computeShieldedSpendNullifier(
          {
            ownerSecret: donorOwnerSecret,
            noteCommitment: donorChange.commitment,
          },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
        computeShieldedBudgetUseNullifier(
          {
            policySalt,
            budgetNoteCommitment: budgetCommitment,
            useNonce: additionalFundingUseNonce,
          },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
      ],
      outputCommitments: [
        additionalFundingBudgetCommitment,
        additionalFundingDonorChange.commitment,
      ],
      outputCiphertexts: [
        encryptedAdditionalFundingBudget.ciphertextHex,
        additionalFundingDonorChange.ciphertextHex,
      ],
    };
    const additionalReceive = await prepareFundReceive(pool, additionalFundingData, {
      ...fundingFixture.continuation,
      ...receiverWitness,
    });
    const { signals: additionalFundingSignals, witness: additionalFundingPublicInputs } =
      buildShieldedPoolPublicInputs({
        action: 1,
        chainId,
        poolAddress,
        ...additionalFundingData,
      });
    const additionalFundingWitness = {
      ...fundingFixture.continuation,
      ...receiverWitness,
      ...additionalReceive,
      ...additionalFundingPublicInputs,
      donorAmount: "800",
      donorNonce: "109",
      donorCiphertextHash: String(donorChange.ciphertextHashField),
      donorDepth: additionalFundingDonorMembership.depth,
      donorIndex: additionalFundingDonorMembership.index,
      donorSiblings: additionalFundingDonorMembership.siblings,
      eligibleFrom: String(eligibleFrom),
      oldBudgetRemainingPeriods: "12",
      oldBudgetNonce: String(budgetNonce),
      oldBudgetCiphertextHash: String(encryptedBudget.ciphertextHashField),
      oldBudgetDepth: additionalFundingBudgetMembership.depth,
      oldBudgetIndex: additionalFundingBudgetMembership.index,
      oldBudgetSiblings: additionalFundingBudgetMembership.siblings,
      budgetUseNonce: String(additionalFundingUseNonce),
      budgetPeriods: "3",
      budgetNonce: String(additionalFundingBudgetNonce),
      changeNonce: String(additionalFundingChangeNonce),
    };
    const additionalFundingProof = await prove(
      "fund",
      additionalFundingWitness,
      additionalFundingSignals,
    );
    const continuationAsInitialSignals = [...additionalFundingSignals];
    continuationAsInitialSignals[2] = 0n;
    expect(
      await adapter.verifyProof(3, 1, additionalFundingProof, continuationAsInitialSignals),
    ).to.equal(false);
    const tamperedAdditionalFunding = {
      ...additionalFundingData,
      outputCommitments: [
        additionalFundingBudgetCommitment + 1n,
        additionalFundingDonorChange.commitment,
      ],
    };
    await expect(
      pool.fund(tamperedAdditionalFunding, additionalFundingProof),
    ).to.be.revertedWithCustomError(pool, "InvalidReceiveProof");
    const additionalFundingReceipt = await (
      await pool.fund(additionalFundingData, additionalFundingProof)
    ).wait();
    expect(await pool.nullifierSpent(additionalFundingData.inputNullifiers[0])).to.equal(true);
    expect(await pool.nullifierSpent(additionalFundingData.inputNullifiers[1])).to.equal(true);
    expect(
      await pool.nullifierSpent(
        computeShieldedSpendNullifier(
          {
            ownerSecret: heirKeys.ownerSecret,
            noteCommitment: budgetCommitment,
          },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
      ),
    ).to.equal(false);
    expect(await pool.commitmentExists(budgetCommitment)).to.equal(true);
    expect(await pool.totalShielded()).to.equal(2000n);
    expect(await token.balanceOf(poolAddress)).to.equal(2000n);
    const recoveredAdditionalFundingPayload = await decryptShieldedNote({
      ciphertext: encryptedAdditionalFundingBudget.ciphertext,
      hpkeIkm: heirKeys.hpkeIkm,
      chainId,
      poolAddress,
    });
    expect(
      verifyShieldedNotePayload(
        {
          payload: recoveredAdditionalFundingPayload,
          ciphertext: encryptedAdditionalFundingBudget.ciphertext,
          noteCommitment: additionalFundingBudgetCommitment,
        },
        { chainId, poolAddress, viewingKey: heirViewingKey },
      ).note.remaining,
    ).to.equal(300n);
    await expect(
      pool.fund(additionalFundingData, additionalFundingProof),
    ).to.be.revertedWithCustomError(pool, "NullifierAlreadySpent");

    const preClaimRoot = (await pool.noteShard(0)).root;
    const budgetMembership = compactMembership(await pool.getNoteMerkleProof(0, 2));
    assert.equal(budgetMembership.depth, "3");
    const spendBudgetTag = computeShieldedSpendNullifier(
      {
        ownerSecret: heirKeys.ownerSecret,
        noteCommitment: budgetCommitment,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const makeClaim = async (count) => {
      const claimAsOf = eligibleFrom + BigInt(count) * PERIOD;
      const remaining = 1200n - BigInt(count) * rate;
      const nextBudgetNonce = 99999n;
      const payoutNonce = 123456n;
      const nextBudgetPayload = encodeShieldedBudgetNotePayload(
        {
          rootIdentityCommitment,
          rootVersionIndex,
          policySalt,
          allocationKeyCommitment,
          heirIdentityCommitment,
          eligibleFrom,
          enrollmentSalt,
          heirOwnerCommitment,
          amountPerPeriod: rate,
          periodDays: PERIOD_DAYS,
          remaining,
          nonce: nextBudgetNonce,
          budgetOrigin: "claim",
        },
        { chainId, poolAddress, viewingKey: heirViewingKey },
      );
      const nextBudgetCiphertext = await encryptPayloadNote(
        { viewingKey: heirViewingKey, chainId, poolAddress },
        nextBudgetPayload,
      );
      const nextBudgetCommitment = computeShieldedBudgetNoteCommitment(
        {
          policyCommitment,
          enrollmentCommitment,
          heirOwnerCommitment,
          amountPerPeriod: rate,
          periodDays: PERIOD_DAYS,
          remaining,
          nonce: nextBudgetNonce,
          budgetOrigin: "claim",
          ciphertextHashField: nextBudgetCiphertext.ciphertextHashField,
        },
        { chainId, poolAddress, viewingKey: heirViewingKey },
      );
      const payoutNote = await encryptValueNote({
        ownerSecret: heirKeys.ownerSecret,
        ownerCommitment: heirOwnerCommitment,
        viewingKey: heirViewingKey,
        chainId,
        poolAddress,
        amount: BigInt(count) * rate,
        nonce: payoutNonce,
      });
      const periodNullifiers = Array.from({ length: 3 }, (_, slot) =>
        slot < count
          ? computeShieldedPeriodNullifier(
              {
                derivedSecretField: claimFixture.witness.derivedSecretField,
                heirIdentityCommitment: claimFixture.heirIdentityCommitment,
                policyCommitment,
                periodIndex: slot,
              },
              { chainId, poolAddress, viewingKey: heirViewingKey },
            )
          : computeShieldedDummyPeriodNullifier(
              {
                ownerSecret: heirKeys.ownerSecret,
                budgetNoteCommitment: budgetCommitment,
                slotIndex: slot,
              },
              { chainId, poolAddress, viewingKey: heirViewingKey },
            ),
      );
      assert.equal(new Set(periodNullifiers.map(String)).size, 3);
      const claimData = {
        ...zeroData(),
        inputShardIds: [0n],
        inputRoots: [preClaimRoot],
        inputNullifiers: [spendBudgetTag],
        periodNullifiers,
        outputCommitments: [nextBudgetCommitment, payoutNote.commitment],
        outputCiphertexts: [nextBudgetCiphertext.ciphertextHex, payoutNote.ciphertextHex],
        relation0: endorsementRoot,
        relation1: trustedRoot,
        asOf: claimAsOf,
        lineageCheckpointId: await lineage.currentCheckpointId(),
      };
      const { signals: claimSignals, witness: claimPublicInputs } = buildShieldedPoolPublicInputs({
        action: 2,
        chainId,
        poolAddress,
        ...claimData,
      });
      const baseWitness = buildShieldedClaimFixture({
        chainId,
        poolAddress,
        periodDays: PERIOD_DAYS,
        claimCount: count,
        remainingPeriods: 12,
        viewingKey: heirViewingKey,
      }).witness;
      const witness = {
        ...baseWitness,
        ...claimPublicInputs,
        policyCommitmentInput: String(policyCommitment),
        enrollmentCommitmentInput: String(enrollmentCommitment),
        eligibleFrom: String(eligibleFrom),
        remainingPeriods: "12",
        budgetNonce: String(budgetNonce),
        budgetCiphertextHash: String(encryptedBudget.ciphertextHashField),
        noteDepth: budgetMembership.depth,
        noteIndex: budgetMembership.index,
        noteSiblings: budgetMembership.siblings,
        newBudgetNonce: String(nextBudgetNonce),
        payoutNonce: String(payoutNonce),
      };
      return {
        claimAsOf,
        claimData,
        claimSignals,
        witness,
        payoutNote,
        nextBudgetCiphertext,
        nextBudgetCommitment,
      };
    };

    const mergedBranch = await hre.networkHelpers.takeSnapshot();
    const mergedClaim = await makeClaim(3);
    const mergedProof = await prove("claim", mergedClaim.witness, mergedClaim.claimSignals);
    await hre.networkHelpers.time.increaseTo(Number(mergedClaim.claimAsOf));
    await pool.claim(mergedClaim.claimData, mergedProof);
    expect(await pool.nullifierSpent(mergedClaim.claimData.inputNullifiers[0])).to.equal(true);
    expect(
      await pool.nullifierSpent(
        computeShieldedSpendNullifier(
          { ownerSecret: heirKeys.ownerSecret, noteCommitment: additionalFundingBudgetCommitment },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
      ),
    ).to.equal(false);
    const mergedRemainder = await decryptShieldedNote({
      ciphertext: mergedClaim.nextBudgetCiphertext.ciphertext,
      hpkeIkm: heirKeys.hpkeIkm,
      chainId,
      poolAddress,
    });
    expect(
      verifyShieldedNotePayload(
        {
          payload: mergedRemainder,
          ciphertext: mergedClaim.nextBudgetCiphertext.ciphertext,
          noteCommitment: mergedClaim.nextBudgetCommitment,
        },
        { chainId, poolAddress, viewingKey: heirViewingKey },
      ).note.remaining,
    ).to.equal(900n);
    await expect(pool.claim(mergedClaim.claimData, mergedProof)).to.be.revertedWithCustomError(
      pool,
      "NullifierAlreadySpent",
    );

    // A spent budget still authenticates its historical enrollment. Continuing
    // funding reads that budget, spends fresh donor value, and preserves its start.
    const historicalBudget = compactMembership(await pool.getNoteMerkleProof(0, 2));
    const continuingDonor = compactMembership(await pool.getNoteMerkleProof(0, 5));
    const continuingRoot = (await pool.noteShard(0)).root;
    const continuedPayload = encodeShieldedBudgetNotePayload(
      {
        rootIdentityCommitment,
        rootVersionIndex,
        policySalt,
        allocationKeyCommitment,
        heirIdentityCommitment,
        eligibleFrom,
        enrollmentSalt,
        heirOwnerCommitment,
        amountPerPeriod: rate,
        periodDays: PERIOD_DAYS,
        remaining: 100n,
        nonce: 221n,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const continuedBudget = await encryptPayloadNote(
      { viewingKey: heirViewingKey, chainId, poolAddress },
      continuedPayload,
    );
    const continuedBudgetCommitment = computeShieldedBudgetNoteCommitment(
      {
        policyCommitment,
        enrollmentCommitment,
        heirOwnerCommitment,
        amountPerPeriod: rate,
        periodDays: PERIOD_DAYS,
        remaining: 100n,
        nonce: 221n,
        ciphertextHashField: continuedBudget.ciphertextHashField,
      },
      { chainId, poolAddress, viewingKey: heirViewingKey },
    );
    const continuedChange = await encryptValueNote({
      ...donorNoteInput,
      amount: 400n,
      nonce: 223n,
    });
    const continuedData = {
      ...zeroData(),
      fundMode: 1n,
      relation0: endorsementRoot,
      relation1: trustedRoot,
      asOf: BigInt((await hre.ethers.provider.getBlock("latest")).timestamp),
      lineageCheckpointId: await lineage.currentCheckpointId(),
      inputRoots: [continuingRoot, continuingRoot],
      inputNullifiers: [
        computeShieldedSpendNullifier(
          {
            ownerSecret: donorOwnerSecret,
            noteCommitment: additionalFundingDonorChange.commitment,
          },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
        computeShieldedBudgetUseNullifier(
          {
            policySalt,
            budgetNoteCommitment: budgetCommitment,
            useNonce: 224n,
          },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
      ],
      outputCommitments: [continuedBudgetCommitment, continuedChange.commitment],
      outputCiphertexts: [continuedBudget.ciphertextHex, continuedChange.ciphertextHex],
    };
    await prepareFundReceive(pool, continuedData, additionalFundingWitness);
    const continuedInputs = buildShieldedPoolPublicInputs({
      action: 1,
      chainId,
      poolAddress,
      ...continuedData,
    });
    const continuedProof = await prove(
      "fund",
      {
        ...additionalFundingWitness,
        ...continuedInputs.witness,
        donorAmount: "500",
        donorNonce: String(additionalFundingChangeNonce),
        donorCiphertextHash: String(additionalFundingDonorChange.ciphertextHashField),
        donorDepth: continuingDonor.depth,
        donorIndex: continuingDonor.index,
        donorSiblings: continuingDonor.siblings,
        oldBudgetDepth: historicalBudget.depth,
        oldBudgetIndex: historicalBudget.index,
        oldBudgetSiblings: historicalBudget.siblings,
        budgetUseNonce: "224",
        budgetPeriods: "1",
        budgetNonce: "221",
        changeNonce: "223",
      },
      continuedInputs.signals,
    );
    await pool.fund(continuedData, continuedProof);
    expect(await pool.nullifierSpent(spendBudgetTag)).to.equal(true);
    expect(await pool.nullifierSpent(continuedData.inputNullifiers[0])).to.equal(true);
    expect(await pool.nullifierSpent(continuedData.inputNullifiers[1])).to.equal(true);
    expect(await pool.totalShielded()).to.equal(2000n);
    await mergedBranch.restore();

    const branch = await hre.networkHelpers.takeSnapshot();
    const onePeriod = await makeClaim(1);
    const oneProof = await prove("claim", onePeriod.witness, onePeriod.claimSignals);
    // Identity knowledge must match the endorsed child and the budget owner.
    // Merely changing the secret cannot authorize this payout.
    assertInvalidCircuitWitness(
      "claim",
      {
        ...onePeriod.witness,
        derivedSecretField: String(BigInt(onePeriod.witness.derivedSecretField) + 1n),
      },
      /Assert Failed/u,
    );
    // At the start of the last second before period 0 matures, the same
    // credential and budget cannot produce a valid claim proof.
    assertInvalidCircuitWitness(
      "claim",
      { ...onePeriod.witness, asOf: String(eligibleFrom + PERIOD - 1n) },
      /Assert Failed/u,
    );
    await expect(pool.claim(onePeriod.claimData, oneProof)).to.be.revertedWithCustomError(
      pool,
      "InvalidClaimTime",
    );
    await hre.networkHelpers.time.increaseTo(Number(onePeriod.claimAsOf));
    // Revoking an endorsement keeps the old snapshot usable for 15 minutes,
    // then rejects the same real proof at the exact retirement deadline.
    const parentsDigest = computeLineageParentsDigest({
      fatherIdentityCommitment: onePeriod.witness.fatherIdentityCommitment,
      motherIdentityCommitment: onePeriod.witness.motherIdentityCommitment,
    });
    const firstEndorsementLeaf = computeLineageEndorsementLeaf({
      identityCommitment: heirIdentityCommitment,
      parentsDigest,
      versionIndex: onePeriod.witness.versionIndex,
      endorser: hre.ethers.getAddress(hre.ethers.toBeHex(BigInt(onePeriod.witness.endorser), 20)),
      writtenAt: onePeriod.witness.writtenAt,
    });
    const endorsementTree = createLineageTree([101n, firstEndorsementLeaf, 303n, 0n, 505n]);
    expect(endorsementTree.root).to.equal(endorsementRoot);
    endorsementTree.update(1, 0n);
    await lineage.setRoot(0, endorsementTree.root);
    const revokedCheckpoint = await lineage.getCheckpoint(onePeriod.claimData.lineageCheckpointId);
    await pool.claim.staticCall(onePeriod.claimData, oneProof);
    await hre.networkHelpers.time.increaseTo(Number(revokedCheckpoint.retiredAt + 900n));
    await expect(pool.claim(onePeriod.claimData, oneProof)).to.be.revertedWithCustomError(
      pool,
      "UnknownLineageRoot",
    );
    // Re-endorse a new version for the same personHash. It still uses the
    // original private policy/enrollment and preserves the unpaid period.
    const renewedVersionIndex = BigInt(onePeriod.witness.versionIndex) + 1n;
    const renewedWrittenAt = onePeriod.claimAsOf - 60n;
    const renewedLeaf = computeLineageEndorsementLeaf({
      identityCommitment: heirIdentityCommitment,
      parentsDigest,
      versionIndex: renewedVersionIndex,
      endorser: hre.ethers.getAddress(hre.ethers.toBeHex(BigInt(onePeriod.witness.endorser), 20)),
      writtenAt: renewedWrittenAt,
    });
    endorsementTree.update(1, renewedLeaf);
    const renewedRoot = endorsementTree.root;
    const renewedPath = endorsementTree.generateProof(1);
    await lineage.setRoot(0, renewedRoot);
    await expect(pool.claim(onePeriod.claimData, oneProof)).to.be.revertedWithCustomError(
      pool,
      "UnknownLineageRoot",
    );
    const renewedClaimData = {
      ...onePeriod.claimData,
      relation0: renewedRoot,
      asOf: BigInt((await hre.ethers.provider.getBlock("latest")).timestamp),
      lineageCheckpointId: await lineage.currentCheckpointId(),
    };
    const { signals: renewedClaimSignals, witness: renewedClaimPublicInputs } =
      buildShieldedPoolPublicInputs({
        action: 2,
        chainId,
        poolAddress,
        ...renewedClaimData,
      });
    const renewedWitness = {
      ...onePeriod.witness,
      ...renewedClaimPublicInputs,
      versionIndex: String(renewedVersionIndex),
      writtenAt: String(renewedWrittenAt),
      endorsementDepth: String(renewedPath.siblings.length),
      endorsementIndex: String(renewedPath.index),
      endorsementSiblings: [
        ...renewedPath.siblings.map(String),
        ...Array(64 - renewedPath.siblings.length).fill("0"),
      ],
    };
    const renewedProof = await prove("claim", renewedWitness, renewedClaimSignals);
    const oneReceipt = await (await pool.claim(renewedClaimData, renewedProof)).wait();
    expect(await pool.nullifierSpent(onePeriod.claimData.periodNullifiers[0])).to.equal(true);
    expect(await pool.commitmentExists(onePeriod.claimData.outputCommitments[0])).to.equal(true);
    const onePayoutPayload = await decryptShieldedNote({
      ciphertext: onePeriod.payoutNote.ciphertext,
      hpkeIkm: heirKeys.hpkeIkm,
      chainId,
      poolAddress,
    });
    expect(
      verifyShieldedNotePayload(
        {
          payload: onePayoutPayload,
          ciphertext: onePeriod.payoutNote.ciphertext,
          noteCommitment: onePeriod.payoutNote.commitment,
        },
        { chainId, poolAddress, viewingKey: heirViewingKey },
      ).note.amount,
    ).to.equal(100n);
    const oneRemainingPayload = await decryptShieldedNote({
      ciphertext: onePeriod.nextBudgetCiphertext.ciphertext,
      hpkeIkm: heirKeys.hpkeIkm,
      chainId,
      poolAddress,
    });
    expect(
      verifyShieldedNotePayload(
        {
          payload: oneRemainingPayload,
          ciphertext: onePeriod.nextBudgetCiphertext.ciphertext,
          noteCommitment: onePeriod.nextBudgetCommitment,
        },
        { chainId, poolAddress, viewingKey: heirViewingKey },
      ).note.remaining,
    ).to.equal(1100n);
    await branch.restore();

    // A synthetic budget contains only two whole periods. A three-period
    // claim underflows even when all three periods are already due.
    const threePeriods = await makeClaim(3);
    const underfundedBudgetCommitment = poseidon8([
      computeShieldedScopedPurpose(202610210301n, { chainId, poolAddress }),
      policyCommitment,
      enrollmentCommitment,
      computeShieldedBudgetOwnerAuthorization(
        { heirOwnerCommitment, viewingKey: heirViewingKey },
        { chainId, poolAddress },
      ),
      rate,
      200n,
      additionalFundingBudgetNonce,
      encryptedAdditionalFundingBudget.ciphertextHashField,
    ]);
    const underfundedClaimData = {
      ...threePeriods.claimData,
      inputRoots: [underfundedBudgetCommitment],
      inputNullifiers: [
        computeShieldedSpendNullifier(
          {
            ownerSecret: heirKeys.ownerSecret,
            noteCommitment: underfundedBudgetCommitment,
          },
          { chainId, poolAddress, viewingKey: heirViewingKey },
        ),
      ],
      periodNullifiers: [...threePeriods.claimData.periodNullifiers],
      // Match the field arithmetic the circuit would perform without its
      // uint128/uint64 range checks. This isolates the underflow guard: all
      // input membership, note ownership, and output hashes still line up.
      outputCommitments: [
        poseidon8([
          computeShieldedScopedPurpose(202610210302n, { chainId, poolAddress }),
          policyCommitment,
          enrollmentCommitment,
          computeShieldedBudgetOwnerAuthorization(
            { heirOwnerCommitment, viewingKey: heirViewingKey },
            { chainId, poolAddress },
          ),
          rate,
          FIELD - 100n,
          99999n,
          threePeriods.nextBudgetCiphertext.ciphertextHashField,
        ]),
        threePeriods.claimData.outputCommitments[1],
      ],
    };
    const { signals: underfundedClaimSignals, witness: underfundedClaimPublicInputs } =
      buildShieldedPoolPublicInputs({
        action: 2,
        chainId,
        poolAddress,
        ...underfundedClaimData,
      });
    assertInvalidCircuitWitness(
      "claim",
      {
        ...threePeriods.witness,
        ...underfundedClaimPublicInputs,
        remainingPeriods: "2",
        budgetNonce: String(additionalFundingBudgetNonce),
        budgetCiphertextHash: String(encryptedAdditionalFundingBudget.ciphertextHashField),
        noteDepth: "0",
        noteIndex: "0",
        noteSiblings: Array(32).fill("0"),
      },
      /ShieldedClaim/u,
    );

    const threePeriodsClaim = await makeClaim(3);
    const threeProof = await prove(
      "claim",
      threePeriodsClaim.witness,
      threePeriodsClaim.claimSignals,
    );
    // The fixed-shape witness supports at most three period indices.
    assertInvalidCircuitWitness(
      "claim",
      { ...threePeriodsClaim.witness, periodIndices: ["0", "1", "2", "3"] },
      /Too many values for input signal periodIndices/u,
    );
    expect(onePeriod.claimData.periodNullifiers[0]).to.equal(
      threePeriodsClaim.claimData.periodNullifiers[0],
    );
    await hre.networkHelpers.time.increaseTo(Number(threePeriodsClaim.claimAsOf));
    await lineage.setRoot(1, trustedRoot + 1n);
    await pool.claim.staticCall(threePeriodsClaim.claimData, threeProof);
    await expect(
      pool.claim(
        {
          ...threePeriodsClaim.claimData,
          lineageCheckpointId: await lineage.currentCheckpointId(),
        },
        threeProof,
      ),
    ).to.be.revertedWithCustomError(pool, "UnknownLineageRoot");
    await lineage.setRoot(1, trustedRoot);
    const threeReceipt = await (await pool.claim(threePeriodsClaim.claimData, threeProof)).wait();
    for (const periodTag of threePeriodsClaim.claimData.periodNullifiers) {
      expect(await pool.nullifierSpent(periodTag)).to.equal(true);
    }
    expect(await pool.nullifierSpent(spendBudgetTag)).to.equal(true);
    expect(await pool.totalShielded()).to.equal(2000n);
    const payoutPayload = await decryptShieldedNote({
      ciphertext: threePeriodsClaim.payoutNote.ciphertext,
      hpkeIkm: heirKeys.hpkeIkm,
      chainId,
      poolAddress,
    });
    expect(
      verifyShieldedNotePayload(
        {
          payload: payoutPayload,
          ciphertext: threePeriodsClaim.payoutNote.ciphertext,
          noteCommitment: threePeriodsClaim.payoutNote.commitment,
        },
        { chainId, poolAddress, viewingKey: heirViewingKey },
      ).note.amount,
    ).to.equal(300n);
    await expect(pool.claim(threePeriodsClaim.claimData, threeProof)).to.be.revertedWithCustomError(
      pool,
      "NullifierAlreadySpent",
    );
    expect(() =>
      buildShieldedClaimFixture({
        chainId,
        poolAddress,
        periodDays: PERIOD_DAYS,
        claimCount: 4,
        remainingPeriods: 13,
      }),
    ).to.throw(RangeError);
    console.log(
      `local Hardhat gas (not release evidence): fundInitial=${fundReceipt.gasUsed} fundContinuation=${additionalFundingReceipt.gasUsed} claim1=${oneReceipt.gasUsed} claim3=${threeReceipt.gasUsed}`,
    );
  });

  for (const assetKind of ["erc20", "native"]) {
    it(`privately transfers one owner's notes through a real proof without changing pool assets (${assetKind})`, async function () {
      const artifacts = checkedCurrentArtifacts(["shield", "privateTransfer"]);
      if (artifacts.missing) {
        console.log(
          `Skipping local private transfer proof test; run npm run zk:setup (${artifacts.missing.length} public artifacts absent)`,
        );
        this.skip();
      }

      const [depositor] = await hre.ethers.getSigners();
      const generated = await deployCurrentGeneratedVerifiers(
        ["shield", "privateTransfer"],
        depositor,
      );
      const adapter = await deployShieldedPoolVerifierAdapter(hre, generated);
      const token = await hre.ethers.deployContract("ShieldedPoolTokenMock");
      const lineage = await hre.ethers.deployContract("ShieldedPoolLineageMock");
      const poseidon = await hre.ethers.deployContract("PoseidonT3");
      await Promise.all(
        [adapter, token, lineage, poseidon].map((contract) => contract.waitForDeployment()),
      );
      const native = assetKind === "native";
      const Pool = await hre.ethers.getContractFactory(
        native ? "ShieldedNativePool" : "ShieldedErc20Pool",
        {
          libraries: { PoseidonT3: await poseidon.getAddress() },
        },
      );
      const receive = await deployMockReceiveAuthorization(hre);
      const pool = await Pool.deploy(
        ...(native ? [] : [await token.getAddress()]),
        await lineage.getAddress(),
        await adapter.getAddress(),
        ...receive.constructorArgs,
      );
      await pool.waitForDeployment();
      const poolAddress = await pool.getAddress();
      const chainId = (await hre.ethers.provider.getNetwork()).chainId;

      const sourceOwners = [1101n, 1101n];
      const sourceAmounts = [70n, 30n];
      const sourceNonces = [11n, 21n];
      const sourceNotes = [];
      if (!native) {
        await token.mint(depositor.address, 100n);
        await token.approve(poolAddress, 100n);
      }
      for (let index = 0; index < 2; index += 1) {
        const ownerSecret = sourceOwners[index];
        const hpkeIkm = hre.ethers.getBytes(
          hre.ethers.zeroPadValue(index === 0 ? "0x1111" : "0x2222", 32),
        );
        const viewingKey = await deriveShieldedViewPublicKey(hpkeIkm);
        const noteInput = { ownerSecret, viewingKey, chainId, poolAddress };
        const realNote = await encryptValueNote({
          ...noteInput,
          amount: sourceAmounts[index],
          nonce: sourceNonces[index],
        });
        const dummyNote = await encryptValueNote({
          ...noteInput,
          amount: 0n,
          nonce: sourceNonces[index] + 1n,
        });
        const shieldData = {
          ...zeroData(),
          outputCommitments: [realNote.commitment, dummyNote.commitment],
          outputCiphertexts: [realNote.ciphertextHex, dummyNote.ciphertextHex],
        };
        const { signals: shieldSignals, witness: shieldPublicInputs } =
          buildShieldedPoolPublicInputs({
            action: 0,
            chainId,
            poolAddress,
            ...shieldData,
            amount: sourceAmounts[index],
          });
        const shieldProof = await prove(
          "shield",
          {
            ...shieldPublicInputs,
            ownerSecret: String(ownerSecret),
            outputAmounts: [String(sourceAmounts[index]), "0"],
            outputNonces: [String(sourceNonces[index]), String(sourceNonces[index] + 1n)],
          },
          shieldSignals,
        );
        await (
          await pool.shield(
            sourceAmounts[index],
            shieldData,
            shieldProof,
            native ? { value: sourceAmounts[index] } : {},
          )
        ).wait();
        sourceNotes.push(realNote);
      }

      const sourceRoot = (await pool.noteShard(0)).root;
      const sourceMemberships = [0, 2].map(async (leafIndex) =>
        compactMembership(await pool.getNoteMerkleProof(0, leafIndex)),
      );
      const memberships = await Promise.all(sourceMemberships);
      const recipients = await Promise.all(
        [
          { ownerSecret: 3303n, amount: 40n, nonce: 31n, hpkeIkm: "0x3333" },
          { ownerSecret: 4404n, amount: 60n, nonce: 32n, hpkeIkm: "0x4444" },
        ].map(async (recipient) => {
          const hpkeIkm = hre.ethers.getBytes(hre.ethers.zeroPadValue(recipient.hpkeIkm, 32));
          const viewingKey = await deriveShieldedReceivePublicKey(hpkeIkm);
          const nonce = deriveShieldedReceiveOwnerNonce(viewingKey);
          const ownerCommitment = computeShieldedValueOwnerCommitment(recipient.ownerSecret, nonce);
          const note = await encryptValueNote({
            ownerCommitment,
            viewingKey,
            chainId,
            poolAddress,
            amount: recipient.amount,
            ownerSecret: recipient.ownerSecret,
            nonce,
          });
          return { ...recipient, nonce, hpkeIkm, viewingKey, ownerCommitment, note };
        }),
      );
      const transferSpend = valueSpendInputs({
        notes: sourceNotes,
        ownerSecrets: sourceOwners,
        memberships,
        roots: [sourceRoot, sourceRoot],
        chainId,
        poolAddress,
      });
      const inputNullifiers = transferSpend.data.inputNullifiers;
      const transferData = {
        ...zeroData(),
        ...transferSpend.data,
        outputCommitments: recipients.map(({ note }) => note.commitment),
        outputCiphertexts: recipients.map(({ note }) => note.ciphertextHex),
      };
      const transferReceive = await prepareTransferReceive(
        pool,
        transferData,
        recipients,
        sourceOwners[0],
      );
      const { signals: transferSignals, witness: transferPublicInputs } =
        buildShieldedPoolPublicInputs({
          action: 3,
          chainId,
          poolAddress,
          ...transferData,
        });
      const transferProof = await prove(
        "privateTransfer",
        {
          ...transferPublicInputs,
          ...transferSpend.witness,
          ...transferReceive,
          outputOwnerCommitments: recipients.map(({ ownerCommitment }) => String(ownerCommitment)),
          outputAmounts: recipients.map(({ amount }) => String(amount)),
          outputNonces: recipients.map(({ nonce }) => String(nonce)),
        },
        transferSignals,
      );
      expect(await adapter.verifyProof(5, 1, transferProof, transferSignals)).to.equal(true);
      const tampered = {
        ...transferData,
        outputCiphertexts: [
          `${transferData.outputCiphertexts[0].slice(0, -2)}${(
            Number.parseInt(transferData.outputCiphertexts[0].slice(-2), 16) ^ 1
          )
            .toString(16)
            .padStart(2, "0")}`,
          transferData.outputCiphertexts[1],
        ],
      };
      await expect(pool.privateTransfer(tampered, transferProof)).to.be.revertedWithCustomError(
        pool,
        "InvalidReceiveProof",
      );
      const receipt = await (await pool.privateTransfer(transferData, transferProof)).wait();
      for (const nullifier of inputNullifiers) {
        expect(await pool.nullifierSpent(nullifier)).to.equal(true);
      }
      for (const recipient of recipients) {
        expect(await pool.commitmentExists(recipient.note.commitment)).to.equal(true);
        const payload = await decryptShieldedNote({
          ciphertext: recipient.note.ciphertext,
          hpkeIkm: recipient.hpkeIkm,
          chainId,
          poolAddress,
        });
        const recovered = verifyShieldedNotePayload(
          {
            payload,
            ciphertext: recipient.note.ciphertext,
            noteCommitment: recipient.note.commitment,
          },
          { chainId, poolAddress },
        );
        expect(recovered.note.amount).to.equal(recipient.amount);
        expect(recovered.note.ownerCommitment).to.equal(recipient.ownerCommitment);
      }
      expect(await pool.totalShielded()).to.equal(100n);
      expect(
        await (native ? hre.ethers.provider.getBalance(poolAddress) : token.balanceOf(poolAddress)),
      ).to.equal(100n);
      await expect(pool.privateTransfer(transferData, transferProof)).to.be.revertedWithCustomError(
        pool,
        "NullifierAlreadySpent",
      );

      // The first recipient owns only this payout note. It can immediately make
      // a private transfer without waiting for another claim or a zero-value note.
      const singleSource = recipients[0];
      const singleRoot = (await pool.noteShard(0)).root;
      const singlePath = compactMembership(await pool.getNoteMerkleProof(0, 4));
      const singleDestinations = await Promise.all(
        [
          { ownerSecret: 5505n, amount: 25n, nonce: 41n, hpkeIkm: "0x5555" },
          { ownerSecret: 3303n, amount: 15n, nonce: 42n, hpkeIkm: "0x3333" },
        ].map(async (destination) => {
          const hpkeIkm = hre.ethers.getBytes(hre.ethers.zeroPadValue(destination.hpkeIkm, 32));
          const viewingKey = await deriveShieldedReceivePublicKey(hpkeIkm);
          const nonce = deriveShieldedReceiveOwnerNonce(viewingKey);
          const ownerCommitment = computeShieldedValueOwnerCommitment(
            destination.ownerSecret,
            nonce,
          );
          const note = await encryptValueNote({
            ownerCommitment,
            viewingKey,
            chainId,
            poolAddress,
            amount: destination.amount,
            ownerSecret: destination.ownerSecret,
            nonce,
          });
          return { ...destination, nonce, hpkeIkm, viewingKey, ownerCommitment, note };
        }),
      );
      const singleSpend = valueSpendInputs({
        notes: [singleSource.note],
        ownerSecrets: [singleSource.ownerSecret],
        memberships: [singlePath],
        roots: [singleRoot],
        chainId,
        poolAddress,
      });
      const singleNullifiers = singleSpend.data.inputNullifiers;
      const singleData = {
        ...zeroData(),
        ...singleSpend.data,
        outputCommitments: singleDestinations.map(({ note }) => note.commitment),
        outputCiphertexts: singleDestinations.map(({ note }) => note.ciphertextHex),
      };
      const singleReceive = await prepareTransferReceive(
        pool,
        singleData,
        singleDestinations,
        singleSource.ownerSecret,
      );
      const { signals: singleSignals, witness: singlePublicInputs } = buildShieldedPoolPublicInputs(
        {
          action: 3,
          chainId,
          poolAddress,
          ...singleData,
        },
      );
      const singleProof = await prove(
        "privateTransfer",
        {
          ...singlePublicInputs,
          ...singleSpend.witness,
          ...singleReceive,
          outputOwnerCommitments: singleDestinations.map(({ ownerCommitment }) =>
            String(ownerCommitment),
          ),
          outputAmounts: singleDestinations.map(({ amount }) => String(amount)),
          outputNonces: singleDestinations.map(({ nonce }) => String(nonce)),
        },
        singleSignals,
      );
      expect(await adapter.verifyProof(5, 1, singleProof, singleSignals)).to.equal(true);
      await expect(
        pool.privateTransfer(
          {
            ...singleData,
            inputRoots: [sourceRoot],
          },
          singleProof,
        ),
      ).to.be.revertedWithCustomError(pool, "InvalidReceiveProof");
      const singleReceipt = await (await pool.privateTransfer(singleData, singleProof)).wait();
      for (const nullifier of singleNullifiers) {
        expect(await pool.nullifierSpent(nullifier)).to.equal(true);
      }
      for (const destination of singleDestinations) {
        const payload = await decryptShieldedNote({
          ciphertext: destination.note.ciphertext,
          hpkeIkm: destination.hpkeIkm,
          chainId,
          poolAddress,
        });
        const recovered = verifyShieldedNotePayload(
          {
            payload,
            ciphertext: destination.note.ciphertext,
            noteCommitment: destination.note.commitment,
          },
          { chainId, poolAddress },
        );
        expect(recovered.note.amount).to.equal(destination.amount);
      }
      expect(await pool.totalShielded()).to.equal(100n);
      expect(
        await (native ? hre.ethers.provider.getBalance(poolAddress) : token.balanceOf(poolAddress)),
      ).to.equal(100n);
      await expect(pool.privateTransfer(singleData, singleProof)).to.be.revertedWithCustomError(
        pool,
        "NullifierAlreadySpent",
      );
      console.log(
        `local Hardhat gas (not release evidence): privateTransfer(2 real inputs)=${receipt.gasUsed} privateTransfer(1 real input)=${singleReceipt.gasUsed}`,
      );
    });
  }
});
