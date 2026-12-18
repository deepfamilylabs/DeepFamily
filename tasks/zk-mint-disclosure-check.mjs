/* MintDisclosure v1 checker for the mint_disclosure circuit artifact. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { poseidon4 } from "poseidon-lite";
import {
  MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC,
  SNARK_SCALAR_FIELD,
  computeMintDisclosureFields,
} from "@deepfamily/protocol-core";
import { resolveDescriptorNodeArtifactCandidates } from "../lib/proofCommon.js";
import { MINT_DISCLOSURE_PROOF_DESCRIPTOR } from "../lib/proofDescriptors.js";
import {
  DEFAULT_WASM_CANDIDATES,
  DEFAULT_ZKEY_CANDIDATES,
  resolveExistingFile,
} from "./zk-generate-mint-disclosure-proof.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UINT32_MAX = (1n << 32n) - 1n;
const UINT160_MAX = (1n << 160n) - 1n;
const DEFAULT_VKEY_CANDIDATES = resolveDescriptorNodeArtifactCandidates(
  __dirname,
  MINT_DISCLOSURE_PROOF_DESCRIPTOR,
  "vkey",
);

function normalizeBigIntField(value, label, { maximum } = {}) {
  if (value === undefined || value === null || value === "")
    throw new Error(`${label} is required`);
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error(`${label} must use a decimal string for large integers`);
  }
  let normalized;
  try {
    normalized = BigInt(value);
  } catch {
    throw new Error(`${label} must be a non-negative integer-like value`);
  }
  if (normalized < 0n || (maximum !== undefined && normalized > maximum)) {
    throw new Error(
      maximum === undefined
        ? `${label} must be non-negative`
        : `${label} must be in [0, ${maximum}]`,
    );
  }
  return normalized;
}

function validateMintDisclosureInput(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Input JSON must be a MintDisclosure v1 witness");
  }
  const input = {
    nameField: normalizeBigIntField(raw.nameField, "nameField", {
      maximum: SNARK_SCALAR_FIELD - 1n,
    }),
    derivedSecretField: normalizeBigIntField(raw.derivedSecretField, "derivedSecretField", {
      maximum: SNARK_SCALAR_FIELD - 1n,
    }),
    packedBirthGenderField: normalizeBigIntField(
      raw.packedBirthGenderField,
      "packedBirthGenderField",
      { maximum: (1n << 41n) - 1n },
    ),
    minterAddress: normalizeBigIntField(raw.minterAddress, "minterAddress", {
      maximum: UINT160_MAX,
    }),
    selfSuiteId: normalizeBigIntField(raw.selfSuiteId, "selfSuiteId", { maximum: UINT32_MAX }),
    disclosureMask: normalizeBigIntField(raw.disclosureMask, "disclosureMask", { maximum: 1023n }),
    birthCutoff: normalizeBigIntField(raw.birthCutoff, "birthCutoff", { maximum: UINT32_MAX }),
    mintContext: normalizeBigIntField(raw.mintContext, "mintContext", {
      maximum: SNARK_SCALAR_FIELD - 1n,
    }),
  };
  if (input.selfSuiteId === 0n) throw new Error("selfSuiteId must be nonzero");
  if (input.derivedSecretField === 0n) throw new Error("derivedSecretField must be nonzero");
  const packed = input.packedBirthGenderField;
  if (((packed >> 17n) & 255n) > 12n || ((packed >> 9n) & 255n) > 31n) {
    throw new Error("packedBirthGenderField contains an out-of-range month or day");
  }
  return input;
}

async function computeExpectedSignals(input) {
  const suiteCommitment = poseidon4([1000n, input.selfSuiteId, 0n, 0n]);
  const nameSecretCommitment = poseidon4([
    1001n,
    input.nameField,
    input.derivedSecretField,
    suiteCommitment,
  ]);
  const values = {
    identityCommitment: poseidon4([
      1002n,
      nameSecretCommitment,
      input.packedBirthGenderField,
      suiteCommitment,
    ]),
    ...computeMintDisclosureFields(input),
    minter: input.minterAddress,
    suiteCommitment,
  };
  return MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.fieldOrder.map((name) => values[name].toString());
}

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), filePath), "utf8"));
}

function loadPublicSignals(filePath) {
  const raw = loadJson(filePath);
  const signals = Array.isArray(raw) ? raw : raw?.publicSignals;
  if (!Array.isArray(signals)) {
    throw new Error(`Unsupported public signals JSON structure in ${filePath}`);
  }
  return signals.map(String);
}

function comparePublicSignals(expected, actual) {
  const mismatches = [];
  const maxLength = Math.max(expected.length, actual.length);
  for (let index = 0; index < maxLength; index += 1) {
    const expectedValue = expected[index]?.toString();
    const actualValue = actual[index]?.toString();
    if (expectedValue !== actualValue) {
      mismatches.push({ index, expected: expectedValue, actual: actualValue });
    }
  }
  return { match: mismatches.length === 0, mismatches };
}

function parseArgs(rawArgs) {
  const args = { prove: false, help: false };
  for (let index = 0; index < rawArgs.length; index += 1) {
    const current = rawArgs[index];
    if (["--input", "--public", "--wasm", "--zkey", "--vkey"].includes(current)) {
      args[current.slice(2)] = rawArgs[++index];
    } else if (current === "--prove") {
      args.prove = true;
    } else if (current === "--help" || current === "-h") {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${current}`);
    }
  }
  return args;
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help || !args.input) {
    console.log(
      "Usage: node tasks/zk-mint-disclosure-check.mjs --input FILE [--public FILE] [--prove] [--wasm FILE] [--zkey FILE] [--vkey FILE]",
    );
    if (!args.help) process.exitCode = 1;
    return;
  }

  const input = validateMintDisclosureInput(loadJson(args.input));
  const expectedSignals = await computeExpectedSignals(input);
  console.log("MintDisclosure v1 expected public signals:");
  MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.fieldOrder.forEach((name, index) => {
    console.log(`  ${name}: ${expectedSignals[index]}`);
  });

  if (args.public) {
    const comparison = comparePublicSignals(expectedSignals, loadPublicSignals(args.public));
    if (!comparison.match) {
      console.error("Provided public signals do not match:", comparison.mismatches);
      process.exitCode = 1;
    }
  }

  if (args.prove) {
    const wasmPath = resolveExistingFile(
      "mint disclosure wasm",
      args.wasm,
      DEFAULT_WASM_CANDIDATES,
    );
    const zkeyPath = resolveExistingFile(
      "mint disclosure zkey",
      args.zkey,
      DEFAULT_ZKEY_CANDIDATES,
    );
    const vkeyPath = resolveExistingFile(
      "mint disclosure vkey",
      args.vkey,
      DEFAULT_VKEY_CANDIDATES,
    );
    const snarkjs = await import("snarkjs");
    const witness = Object.fromEntries(
      Object.entries(input).map(([name, value]) => [name, value.toString()]),
    );
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(witness, wasmPath, zkeyPath);
    const verificationKey = loadJson(vkeyPath);
    if (!(await snarkjs.groth16.verify(verificationKey, publicSignals, proof))) {
      throw new Error("Generated MintDisclosure proof failed verification");
    }
    const comparison = comparePublicSignals(expectedSignals, publicSignals);
    if (!comparison.match) {
      throw new Error(`Generated MintDisclosure signals mismatch: ${JSON.stringify(comparison)}`);
    }
    for (const [index, name] of MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.fieldOrder.entries()) {
      const tampered = [...publicSignals];
      tampered[index] = (BigInt(tampered[index]) ^ 1n).toString();
      if (await snarkjs.groth16.verify(verificationKey, tampered, proof)) {
        throw new Error(`MintDisclosure verifier accepted a changed ${name}`);
      }
    }
    console.log("Generated proof verifies; tampered public signals are rejected.");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().then(
    () => process.exit(process.exitCode ?? 0),
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
}

export {
  comparePublicSignals,
  computeExpectedSignals,
  loadJson,
  loadPublicSignals,
  parseArgs,
  validateMintDisclosureInput,
};
