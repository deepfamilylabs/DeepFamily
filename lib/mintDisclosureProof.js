import path from "node:path";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import {
  formatProofEnvelope,
  normalizeAddressDecimal,
  normalizeGroth16Proof,
  resolveArtifactFile,
  resolveDescriptorNodeArtifactCandidates,
} from "./proofCommon.js";
import { MINT_DISCLOSURE_PROOF_DESCRIPTOR } from "./proofDescriptors.js";
import {
  MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC,
  computeMintDisclosureFields,
  mintCommitments,
  decodeMintDisclosurePublicSignals,
  normalizePublicSignalsForSpec,
} from "@deepfamily/protocol-core";
import {
  DEFAULT_IDENTITY_SUITE_ID,
  computePersonHashFromInput,
  normalizeIdentitySuiteId,
} from "./personCommitmentProof.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_WASM_CANDIDATES = resolveDescriptorNodeArtifactCandidates(
  __dirname,
  MINT_DISCLOSURE_PROOF_DESCRIPTOR,
  "wasm",
);
const DEFAULT_ZKEY_CANDIDATES = resolveDescriptorNodeArtifactCandidates(
  __dirname,
  MINT_DISCLOSURE_PROOF_DESCRIPTOR,
  "zkey",
);

function normalizeSignals(publicSignals) {
  return normalizePublicSignalsForSpec(publicSignals, MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC, {
    label: "Mint disclosure",
  });
}

function assertSignalMatches(fieldName, actual, expected) {
  const normalizedExpected = BigInt(expected);
  if (actual !== normalizedExpected) {
    throw new Error(
      `Mint disclosure ${fieldName} public signal mismatch ` +
        `(expected ${normalizedExpected}, got ${actual})`,
    );
  }
}

export function assertMintDisclosurePublicSignalsMatch(built, publicSignals) {
  const normalizedSignals = normalizeSignals(publicSignals);
  const decoded = decodeMintDisclosurePublicSignals(normalizedSignals);
  const expected = {
    identityCommitment: built.person.identityCommitment,
    ...built.disclosureFields,
    minter: built.minter,
    suiteCommitment: built.suiteCommitment,
  };

  for (const fieldName of MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.fieldOrder) {
    assertSignalMatches(fieldName, decoded[fieldName], expected[fieldName]);
  }
  return decoded;
}

function resolveCircuitId(opts) {
  const expected = MINT_DISCLOSURE_PROOF_DESCRIPTOR.circuitId;
  if (opts.circuitId !== undefined && Number(opts.circuitId) !== expected) {
    throw new Error(
      `Mint disclosure descriptor is bound to circuitId ${expected}, got ${opts.circuitId}`,
    );
  }
  return expected;
}

export function buildMintDisclosureInput(person, minterAddress, opts = {}) {
  const selfSuiteId = normalizeIdentitySuiteId(
    opts.selfSuiteId ?? person?.identitySuiteId ?? DEFAULT_IDENTITY_SUITE_ID,
    { label: "selfSuiteId" },
  );
  const minter = BigInt(normalizeAddressDecimal(minterAddress, "minter"));
  if (minter < 0n || minter >= 1n << 160n) {
    throw new Error("minter must be a uint160 address value");
  }
  const personIdentity = computePersonHashFromInput(person, { selfSuiteId });
  const canonicalFullName = personIdentity.canonicalFullName;
  const derivedSecretField = personIdentity.derivedSecretField;
  const nameField = personIdentity.nameField;
  const packedBirthGenderField = personIdentity.packedBirthGenderField;
  const suiteCommitment = personIdentity.suiteCommitment;
  if (derivedSecretField === 0n) throw new Error("derivedSecretField must be nonzero");
  const { disclosureMask, birthCutoff, mintContext } = opts;
  const disclosureFields = computeMintDisclosureFields({
    nameField,
    packedBirthGenderField,
    disclosureMask,
    birthCutoff,
    mintContext,
  });
  return {
    input: {
      nameField: nameField.toString(),
      derivedSecretField: derivedSecretField.toString(),
      packedBirthGenderField: packedBirthGenderField.toString(),
      minterAddress: minter.toString(),
      selfSuiteId: selfSuiteId.toString(),
      disclosureMask: disclosureMask.toString(),
      birthCutoff: birthCutoff.toString(),
      mintContext: mintContext.toString(),
    },
    circuitId: resolveCircuitId(opts),
    proofEncodingId: MINT_DISCLOSURE_PROOF_DESCRIPTOR.proofEncodingId,
    selfSuiteId,
    minter,
    canonicalFullName,
    disclosureFields,
    suiteCommitment,
    nameField,
    packedBirthGenderField,
    person: personIdentity,
    descriptor: MINT_DISCLOSURE_PROOF_DESCRIPTOR,
  };
}

export async function generateMintDisclosureProof(person, minterAddress, opts = {}) {
  const built = buildMintDisclosureInput(person, minterAddress, opts);
  const wasmPath = resolveArtifactFile(
    "Mint disclosure circuit wasm",
    opts.wasm,
    DEFAULT_WASM_CANDIDATES,
  );
  const zkeyPath = resolveArtifactFile(
    "Mint disclosure circuit zkey",
    opts.zkey,
    DEFAULT_ZKEY_CANDIDATES,
  );

  if (MINT_DISCLOSURE_PROOF_DESCRIPTOR.proverDriver !== "snarkjs-groth16") {
    throw new Error(`Unsupported prover driver: ${MINT_DISCLOSURE_PROOF_DESCRIPTOR.proverDriver}`);
  }

  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    built.input,
    wasmPath,
    zkeyPath,
    undefined,
    undefined,
    { singleThread: true },
  );
  const normalizedProof = normalizeGroth16Proof(proof);
  const normalizedSignals = normalizeSignals(publicSignals);
  const publicSignalsStruct = assertMintDisclosurePublicSignalsMatch(built, normalizedSignals);

  // Do not keep the identity preimage or witness in the transaction result.
  return {
    proof: normalizedProof,
    publicSignals: normalizedSignals,
    commitments: mintCommitments(publicSignalsStruct),
    proofEnvelope: formatProofEnvelope(normalizedProof, {
      circuitId: built.circuitId,
      proofEncodingId: built.proofEncodingId,
    }),
    artifacts: { wasm: wasmPath, zkey: zkeyPath },
    descriptor: MINT_DISCLOSURE_PROOF_DESCRIPTOR,
  };
}

export default {
  assertMintDisclosurePublicSignalsMatch,
  buildMintDisclosureInput,
  generateMintDisclosureProof,
};
