import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC,
  PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC,
  CANDIDATE_ARGON2ID_PROFILE,
  PROTOCOL_IMPLEMENTATION_STATUS,
  ZERO_BYTES32,
  buildIdentityPasswordBytes,
  bytesToHex,
  canonicalizeFullName,
  computeMintDisclosureFields,
  computeMintContextField,
  computeVersionHash,
  computeIdentityFromDerivedSecret,
  deriveIdentityMaterial,
  normalizePassphrase,
  packSubmitterAndSelfSuiteId,
  utf8Bytes,
  wipeBytes,
} from "../index.js";

const vectorPath = fileURLToPath(
  new URL("../../../protocol-vectors/relationship-versions-v1.json", import.meta.url),
);
const manifestPath = fileURLToPath(
  new URL("../../../protocol-release-manifest.json", import.meta.url),
);
const generatorPath = fileURLToPath(
  new URL("../scripts/generate-golden-vector.mjs", import.meta.url),
);
const vector = JSON.parse(fs.readFileSync(vectorPath, "utf8"));
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const identity = vector.identityInput;

test("release manifest and implementation keep suite 1 explicitly candidate/provisional", () => {
  assert.equal(PROTOCOL_IMPLEMENTATION_STATUS.productionFrozen, false);
  assert.equal(CANDIDATE_ARGON2ID_PROFILE.provisional, true);
  assert.equal(manifest.releaseStatus, "development");
  assert.equal(manifest.identitySuites["1"].status, "candidate-awaiting-device-benchmark");
  assert.deepEqual(manifest.identitySuites["1"].kdf, {
    algorithm: "Argon2id",
    version: 19,
    memoryKiB: 65_536,
    iterations: 3,
    parallelism: 1,
    outputBytes: 32,
  });
});

test("empty passphrase golden vector runs full domain-separated identity Argon2id", async () => {
  const material = await deriveIdentityMaterial({
    identity,
    rawPassphrase: vector.identity.rawPassphrase,
    identitySuiteId: vector.identity.identitySuiteId,
  });
  assert.equal(
    bytesToHex(buildIdentityPasswordBytes("")),
    vector.identity.identityPasswordInputHex,
  );
  assert.equal(bytesToHex(material.identitySalt), vector.identity.identitySaltHex);
  assert.equal(bytesToHex(material.derivedSecretBytes), vector.identity.argon2idOutputHex);
  assert.equal(material.derivedSecretField.toString(), vector.identity.derivedSecretField);
  assert.notEqual(material.derivedSecretField, 0n);
  assert.equal(material.packedBirthGenderField.toString(), vector.identity.packedBirthGenderField);
  assert.equal(material.nameField.toString(), vector.identity.nameField);
  assert.equal(material.suiteCommitment.toString(), vector.identity.suiteCommitment);
  assert.equal(material.nameSecretCommitment.toString(), vector.identity.nameSecretCommitment);
  assert.equal(material.identityCommitment.toString(), vector.identity.identityCommitment);
  assert.equal(material.personHash, vector.identity.personHash);
  assert.notEqual(
    material.personHash,
    computeIdentityFromDerivedSecret({
      identity,
      identitySuiteId: vector.identity.identitySuiteId,
      derivedSecretField: 0n,
    }).personHash,
  );
});

test("golden text vectors preserve original Unicode and converge only across edge whitespace", async () => {
  assert.equal(vector.textPreparation.length, 5);
  for (const expected of vector.textPreparation) {
    assert.equal(canonicalizeFullName(expected.rawFullName), expected.fullName);
    assert.equal(normalizePassphrase(expected.rawPassphrase), expected.passphrase);
    assert.equal(bytesToHex(utf8Bytes(expected.fullName)), expected.fullNameUtf8Hex);
    assert.equal(
      bytesToHex(buildIdentityPasswordBytes(expected.rawPassphrase)),
      expected.identityPasswordInputHex,
    );
    const material = await deriveIdentityMaterial({
      identity: { ...identity, fullName: expected.rawFullName },
      rawPassphrase: expected.rawPassphrase,
      identitySuiteId: 1,
    });
    try {
      assert.equal(bytesToHex(material.identitySalt), expected.identitySaltHex);
      assert.equal(bytesToHex(material.derivedSecretBytes), expected.argon2idOutputHex);
      assert.equal(material.derivedSecretField.toString(), expected.derivedSecretField);
      assert.equal(material.personHash, expected.personHash);
    } finally {
      wipeBytes(material.identitySalt);
      wipeBytes(material.derivedSecretBytes);
    }
  }
  const [exact, trimmed, ...different] = vector.textPreparation;
  assert.equal(exact.personHash, trimmed.personHash);
  assert.equal(new Set([exact, ...different].map((entry) => entry.personHash)).size, 4);
});

test("golden vector freezes every PersonRelation and MintDisclosure public signal in order", () => {
  const relation = vector.zkPublicSignals.personRelation;
  const disclosure = vector.zkPublicSignals.mintDisclosure;
  const relationManifest = manifest.proofRoutes.find((route) => route.purpose === "PersonRelation");
  const disclosureManifest = manifest.proofRoutes.find(
    (route) => route.purpose === "MintDisclosure",
  );

  assert.equal(relation.purpose, PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC.purpose);
  assert.equal(relation.circuitId, 1);
  assert.deepEqual(relation.publicSignalOrder, [
    ...PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC.fieldOrder,
  ]);
  assert.deepEqual(
    relation.publicSignalOrder,
    relationManifest.publicSignals.map(({ name }) => name),
  );
  assert.equal(relation.publicSignals.length, PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC.length);
  assert.equal(relation.publicSignals[0], vector.identity.identityCommitment);
  assert.equal(relation.publicSignals[1], "0");
  assert.equal(relation.publicSignals[2], "0");
  assert.equal(relation.publicSignals[3], vector.context.submitterAndSelfSuiteId);

  assert.equal(computeMintContextField(vector.mint).toString(), vector.mintInputs.mintContext);
  assert.equal(vector.mint.profile.disclosureMask, vector.mintInputs.disclosureMask);
  const expectedFields = computeMintDisclosureFields({
    nameField: vector.identity.nameField,
    packedBirthGenderField: vector.identity.packedBirthGenderField,
    ...vector.mintInputs,
  });
  assert.equal(disclosure.purpose, MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.purpose);
  assert.equal(disclosure.circuitId, 1);
  assert.deepEqual(disclosure.publicSignalOrder, [
    ...MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.fieldOrder,
  ]);
  assert.deepEqual(
    disclosure.publicSignalOrder,
    disclosureManifest.publicSignals.map(({ name }) => name),
  );
  assert.equal(disclosure.publicSignals.length, MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.length);
  assert.equal(disclosure.publicSignals[0], vector.identity.identityCommitment);
  assert.deepEqual(disclosure.publicSignals.slice(1, 5), Object.values(expectedFields).map(String));
  assert.equal(disclosure.publicSignals[5], BigInt(vector.context.submitter).toString());
  assert.equal(disclosure.publicSignals[6], vector.identity.suiteCommitment);
});

test("golden vector generator reproduces the committed bytes and manifest hash", () => {
  const output = execFileSync(process.execPath, [generatorPath, "--check"], {
    encoding: "utf8",
  });
  assert.match(output, new RegExp(`sha256=${manifest.goldenVectors.sha256}\\n$`, "u"));
});

test("the version hash binds each parent hash and reference index", () => {
  const relation = {
    personHash: vector.context.personHash,
    fatherHash: vector.context.fatherHash,
    fatherVersionIndex: vector.context.fatherVersionIndex,
    motherHash: vector.context.motherHash,
    motherVersionIndex: vector.context.motherVersionIndex,
  };
  assert.equal(relation.fatherHash, ZERO_BYTES32);
  assert.equal(computeVersionHash(relation), vector.context.versionHash);
  assert.equal(
    packSubmitterAndSelfSuiteId(vector.context.submitter, 1).toString(),
    vector.context.submitterAndSelfSuiteId,
  );
  const parent = `0x${"33".repeat(32)}`;
  const withFather = { ...relation, fatherHash: parent };
  assert.equal(
    new Set([
      computeVersionHash(relation),
      computeVersionHash(withFather),
      computeVersionHash({ ...withFather, fatherVersionIndex: 1n }),
      computeVersionHash({ ...relation, motherHash: parent }),
      computeVersionHash({ ...relation, motherHash: parent, motherVersionIndex: 1n }),
    ]).size,
    5,
  );
});
