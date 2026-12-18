import { keccak256 } from "ethers";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC,
  PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC,
  buildIdentityPasswordBytes,
  bytesToHex,
  computeMintDisclosureFields,
  buildMintProfile,
  computeMintContextField,
  mintBirthCutoff,
  computeVersionHash,
  deriveIdentityMaterial,
  normalizePassphrase,
  packSubmitterAndSelfSuiteId,
  utf8Bytes,
  wipeBytes,
} from "../index.js";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "../../..");
const vectorPath = path.join(repositoryRoot, "protocol-vectors/relationship-versions-v1.json");

const rawPassphrase = "";
const identitySuiteId = 1;
const submitter = "0x2222222222222222222222222222222222222222";
const identity = Object.freeze({
  fullName: "Alice Smith",
  gender: 2,
  birthYear: 1980,
  birthMonth: 1,
  birthDay: 2,
  isBirthBC: false,
});

function decimal(value) {
  return BigInt(value).toString();
}

function orderedSignals(spec, values) {
  return spec.fieldOrder.map((fieldName) => decimal(values[fieldName]));
}

const material = await deriveIdentityMaterial({
  identity,
  rawPassphrase,
  identitySuiteId,
});
const context = {
  personHash: material.personHash,
  fatherHash: `0x${"00".repeat(32)}`,
  fatherVersionIndex: 0n,
  motherHash: `0x${"00".repeat(32)}`,
  motherVersionIndex: 0n,
};
const packedSubmitter = packSubmitterAndSelfSuiteId(submitter, identitySuiteId);
const profile = buildMintProfile({ identity, disclosureMask: 5, nickname: "River" });
const mint = {
  chainId: 31337,
  contractAddress: "0x1111111111111111111111111111111111111111",
  versionIndex: 1,
  profile,
  avatar: "0x",
  storyPayloadHash: keccak256("0x"),
};
const mintInputs = {
  disclosureMask: profile.disclosureMask,
  birthCutoff: mintBirthCutoff(1767225600),
  mintContext: decimal(computeMintContextField(mint)),
};
const disclosureFields = computeMintDisclosureFields({
  nameField: material.nameField,
  packedBirthGenderField: material.packedBirthGenderField,
  ...mintInputs,
});
const personRelationValues = {
  identityCommitment: material.identityCommitment,
  fatherIdentityCommitment: 0n,
  motherIdentityCommitment: 0n,
  submitterAndSelfSuiteId: packedSubmitter,
};
const mintDisclosureValues = {
  identityCommitment: material.identityCommitment,
  ...disclosureFields,
  minter: BigInt(submitter),
  suiteCommitment: material.suiteCommitment,
};
const exactName = "Ａlice\u00a0  e\u0301";
const exactPassphrase = "Pa\u00a0sse\u0301";
const textPreparation = [];
for (const [id, rawFullName, rawTextPassphrase] of [
  ["exact", exactName, exactPassphrase],
  ["trimmed", `\u0085\u3000${exactName}\n`, `\t ${exactPassphrase}\u3000`],
  ["name-folded", "Alice é", exactPassphrase],
  ["passphrase-composed", exactName, "Pa\u00a0ssé"],
  ["passphrase-space-mapped", exactName, "Pa sse\u0301"],
]) {
  const textMaterial = await deriveIdentityMaterial({
    identity: { ...identity, fullName: rawFullName },
    rawPassphrase: rawTextPassphrase,
    identitySuiteId,
  });
  try {
    textPreparation.push({
      id,
      rawFullName,
      rawPassphrase: rawTextPassphrase,
      fullName: textMaterial.identity.fullName,
      passphrase: normalizePassphrase(rawTextPassphrase),
      fullNameUtf8Hex: bytesToHex(utf8Bytes(textMaterial.identity.fullName)),
      identityPasswordInputHex: bytesToHex(buildIdentityPasswordBytes(rawTextPassphrase)),
      identitySaltHex: bytesToHex(textMaterial.identitySalt),
      argon2idOutputHex: bytesToHex(textMaterial.derivedSecretBytes),
      derivedSecretField: decimal(textMaterial.derivedSecretField),
      personHash: textMaterial.personHash,
    });
  } finally {
    wipeBytes(textMaterial.identitySalt);
    wipeBytes(textMaterial.derivedSecretBytes);
  }
}

const vector = {
  schemaVersion: 1,
  status: "candidate-not-production-frozen",
  identityInput: identity,
  identity: {
    rawPassphrase,
    identitySuiteId,
    canonicalFullName: material.identity.fullName,
    identityPasswordInputHex: bytesToHex(buildIdentityPasswordBytes(rawPassphrase)),
    packedBirthGenderField: decimal(material.packedBirthGenderField),
    identitySaltHex: bytesToHex(material.identitySalt),
    argon2idOutputHex: bytesToHex(material.derivedSecretBytes),
    derivedSecretField: decimal(material.derivedSecretField),
    nameField: decimal(material.nameField),
    suiteCommitment: decimal(material.suiteCommitment),
    nameSecretCommitment: decimal(material.nameSecretCommitment),
    identityCommitment: decimal(material.identityCommitment),
    personHash: material.personHash,
  },
  textPreparation,
  context: {
    personHash: context.personHash,
    fatherHash: context.fatherHash,
    fatherVersionIndex: decimal(context.fatherVersionIndex),
    motherHash: context.motherHash,
    motherVersionIndex: decimal(context.motherVersionIndex),
    submitter,
    submitterAndSelfSuiteId: decimal(packedSubmitter),
    versionHash: computeVersionHash(context),
  },
  mint,
  mintInputs,
  zkPublicSignals: {
    personRelation: {
      purpose: PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC.purpose,
      circuitId: 1,
      publicSignalOrder: [...PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC.fieldOrder],
      publicSignals: orderedSignals(PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC, personRelationValues),
    },
    mintDisclosure: {
      purpose: MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.purpose,
      circuitId: 1,
      publicSignalOrder: [...MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.fieldOrder],
      publicSignals: orderedSignals(MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC, mintDisclosureValues),
    },
  },
};

const serialized = `${JSON.stringify(vector, null, 2)}\n`;
if (process.argv.includes("--check")) {
  if (!fs.existsSync(vectorPath) || fs.readFileSync(vectorPath, "utf8") !== serialized) {
    throw new Error(
      "protocol-vectors/relationship-versions-v1.json is stale; regenerate it with this script",
    );
  }
} else {
  fs.writeFileSync(vectorPath, serialized);
}
process.stdout.write(
  `${path.relative(repositoryRoot, vectorPath)} sha256=${createHash("sha256")
    .update(serialized)
    .digest("hex")}\n`,
);
