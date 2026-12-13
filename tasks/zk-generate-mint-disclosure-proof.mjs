import { task } from "hardhat/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ArgumentType } from "hardhat/types/arguments";
import mintDisclosureProof from "../lib/mintDisclosureProof.js";
import { MINT_DISCLOSURE_PROOF_DESCRIPTOR } from "../lib/proofDescriptors.js";
import { resolveDescriptorNodeArtifactCandidates } from "../lib/proofCommon.js";
import { canonicalizeFullName } from "@deepfamily/protocol-core";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { buildMintDisclosureInput: buildProofInput, generateMintDisclosureProof } =
  mintDisclosureProof;

export const DEFAULT_WASM_CANDIDATES = resolveDescriptorNodeArtifactCandidates(
  __dirname,
  MINT_DISCLOSURE_PROOF_DESCRIPTOR,
  "wasm",
);
export const DEFAULT_ZKEY_CANDIDATES = resolveDescriptorNodeArtifactCandidates(
  __dirname,
  MINT_DISCLOSURE_PROOF_DESCRIPTOR,
  "zkey",
);

export function normalizeNameForHash(value) {
  return canonicalizeFullName(value);
}

export function parseMintDisclosurePersonArgs(args) {
  const fullName = String(args.fullname ?? "");
  const birthYear = Number(args.birthyear ?? 0);
  const birthMonth = Number(args.birthmonth ?? 0);
  const birthDay = Number(args.birthday ?? 0);
  const gender = Number(args.gender ?? 0);
  const derivedSecretField = BigInt(args.derivedsecretfield ?? 0);

  canonicalizeFullName(fullName);
  if (!Number.isInteger(birthYear) || birthYear < 0 || birthYear > 65535) {
    throw new Error("birthYear must be an integer in [0, 65535]");
  }
  if (!Number.isInteger(birthMonth) || birthMonth < 0 || birthMonth > 12) {
    throw new Error("birthMonth must be an integer in [0, 12]");
  }
  if (!Number.isInteger(birthDay) || birthDay < 0 || birthDay > 31) {
    throw new Error("birthDay must be an integer in [0, 31]");
  }
  if (!Number.isInteger(gender) || gender < 0 || gender > 255) {
    throw new Error("gender must be an integer in [0, 255]");
  }
  if (derivedSecretField < 0n) {
    throw new Error("derivedSecretField must be non-negative");
  }

  return {
    fullName,
    derivedSecretField,
    isBirthBC: String(args.birthbc ?? "false").toLowerCase() === "true",
    birthYear,
    birthMonth,
    birthDay,
    gender,
  };
}

export function ensureDirectory(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  } else if (!fs.statSync(dirPath).isDirectory()) {
    throw new Error(`Output path exists and is not a directory: ${dirPath}`);
  }
}

export function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

export function resolveExistingFile(label, explicitPath, candidates) {
  const searchOrder = [];

  if (explicitPath && explicitPath.trim().length > 0) {
    searchOrder.push(path.resolve(process.cwd(), explicitPath));
  }

  for (const candidate of candidates) {
    if (!searchOrder.includes(candidate)) {
      searchOrder.push(candidate);
    }
  }

  for (const candidate of searchOrder) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Unable to locate ${label}. Checked paths:\n${searchOrder.map((p) => `  - ${p}`).join("\n")}`,
  );
}

export function buildMintDisclosureTaskInput(args, defaultMinter = "") {
  const person = parseMintDisclosurePersonArgs(args);
  const minter = args.minter || defaultMinter;
  const opts = {
    selfSuiteId: Number(args.selfsuiteid ?? 1),
    disclosureMask: Number(args.disclosuremask ?? 0),
    birthCutoff: Number(args.birthcutoff),
    mintContext: BigInt(args.mintcontext),
  };

  const built = buildProofInput(person, minter, opts);
  return {
    person,
    opts,
    built,
    minter: built.input.minter,
  };
}

export function logPublicSignals(publicSignals) {
  const [identityCommitment, disclosureBinding, minter, suiteCommitment] = publicSignals.map((x) =>
    x.toString(),
  );
  console.log("\nPublic signals breakdown:");
  console.log("  identityCommitment:", identityCommitment);
  console.log("  disclosureBinding:", disclosureBinding);
  console.log("  minter:", minter);
  console.log("  suiteCommitment:", suiteCommitment);
}

const action = async (args, hre) => {
  console.log("Generating mint-disclosure ZK proof");
  console.log("========================================\n");

  const connection = await hre.network.create();
  const { ethers } = connection;
  const signer = (await ethers.getSigners())[0];
  const defaultMinter = signer ? await signer.getAddress() : "";

  const { person, built, minter, opts } = buildMintDisclosureTaskInput(args, defaultMinter);
  // Never write the witness or derived secret to logs or disk.
  if (args.skipProof) {
    console.log("Validated mint disclosure input. No proof was written.");
    return { disclosureBinding: built.disclosureBinding, minter };
  }
  const outputDir = path.resolve(process.cwd(), args.output);
  ensureDirectory(outputDir);
  const result = await generateMintDisclosureProof(person, minter, {
    ...opts,
    wasm: args.wasm,
    zkey: args.zkey,
  });

  const proofPath = path.join(outputDir, "mint_disclosure_proof.json");
  const publicPath = path.join(outputDir, "mint_disclosure_public.json");

  writeJson(proofPath, result.proof);
  writeJson(publicPath, { publicSignals: result.publicSignals.map(String) });

  console.log("Proof written to:", proofPath);
  console.log("Public signals written to:", publicPath);

  logPublicSignals(result.publicSignals);

  console.log("\nMint disclosure proof generation complete!");
  return { proofEnvelope: result.proofEnvelope, publicSignals: result.publicSignals };
};

function applyTaskOptions(builder) {
  return builder
    .addOption({
      name: "fullname",
      description: "Full name to bind",
      type: ArgumentType.STRING_WITHOUT_DEFAULT,
      defaultValue: undefined,
    })
    .addOption({
      name: "derivedsecretfield",
      description: "Nonzero private field element for a synthetic proof fixture",
      type: ArgumentType.STRING_WITHOUT_DEFAULT,
      defaultValue: undefined,
    })
    .addOption({
      name: "birthbc",
      description: "Is birth year BC (true/false)",
      type: ArgumentType.STRING,
      defaultValue: "false",
    })
    .addOption({
      name: "birthyear",
      description: "Birth year (0=unknown)",
      type: ArgumentType.STRING,
      defaultValue: "0",
    })
    .addOption({
      name: "birthmonth",
      description: "Birth month (0-12)",
      type: ArgumentType.STRING,
      defaultValue: "0",
    })
    .addOption({
      name: "birthday",
      description: "Birth day (0-31)",
      type: ArgumentType.STRING,
      defaultValue: "0",
    })
    .addOption({
      name: "gender",
      description: "Gender (0=Unknown, 1=Male, 2=Female, 3=Other, 4-255=Custom)",
      type: ArgumentType.STRING,
      defaultValue: "0",
    })
    .addOption({
      name: "selfsuiteid",
      description: "Private nonzero uint32 identity suite ID",
      type: ArgumentType.STRING,
      defaultValue: "1",
    })
    .addOption({
      name: "disclosuremask",
      description: "10-bit field selection, defaults to fully private",
      type: ArgumentType.STRING,
      defaultValue: "0",
    })
    .addOption({
      name: "birthcutoff",
      description: "YYYYMMDD adult cutoff from chain time",
      type: ArgumentType.STRING_WITHOUT_DEFAULT,
      defaultValue: undefined,
    })
    .addOption({
      name: "mintcontext",
      description: "Mint context field computed from chain, contract, version and public payload",
      type: ArgumentType.STRING_WITHOUT_DEFAULT,
      defaultValue: undefined,
    })
    .addOption({
      name: "output",
      description: "Output directory for proof files",
      type: ArgumentType.STRING,
      defaultValue: "./proof_output",
    })
    .addOption({
      name: "wasm",
      description: "Override path to mint disclosure circuit wasm",
      type: ArgumentType.STRING,
      defaultValue: "",
    })
    .addOption({
      name: "zkey",
      description: "Override path to mint disclosure circuit zkey",
      type: ArgumentType.STRING,
      defaultValue: "",
    })
    .addOption({
      name: "minter",
      description: "Override minter address for the proof (defaults to signer)",
      type: ArgumentType.STRING,
      defaultValue: "",
    })
    .addFlag({
      name: "skipProof",
      description: "Validate input without proving or writing the witness",
    });
}

export default applyTaskOptions(
  task("generate-mint-disclosure-proof", "Generate a mint-disclosure ZK proof"),
)
  .setAction(() => Promise.resolve({ default: action }))
  .build();
