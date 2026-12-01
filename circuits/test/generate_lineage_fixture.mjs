// Shared lineage fixture for shielded circuit tests, built from live lineage
// commitments and LeanIMT paths.
import { poseidon4 } from "poseidon-lite";
import {
  buildLineageMerkleProof,
  computeIdentityFromDerivedSecret,
  computeLineageEndorsementLeaf,
  computeLineageParentsDigest,
  computeLineageTrustedLeaf,
  createLineageTree,
} from "@deepfamily/protocol-core";

const decimal = (value) => BigInt(value).toString();
const ROOT_IDENTITY_COMMITMENT =
  999906731348348690931474673125571534736129953375838743684789035308171738139n;
const SPOUSE_IDENTITY_COMMITMENT =
  10530360062434969898767262691406169581721187934956950118992600072222112014653n;
const ROOT_VERSION_INDEX = 1n;
const HEIR_VERSION_INDEX = 2n;
const ENDORSER = "0x1111111111111111111111111111111111111111";
const WRITTEN_AT = 1760000000n;

// The circuit's commitment over raw witness fields supports testing suite boundaries
// beyond the IDs supported by the SDK.
export function computeFixtureIdentityCommitment(witness) {
  const suite = poseidon4([1000n, BigInt(witness.suiteId), 0n, 0n]);
  const nameSecret = poseidon4([
    1001n,
    BigInt(witness.nameField),
    BigInt(witness.derivedSecretField),
    suite,
  ]);
  const birthGender =
    BigInt(witness.birthYear) * 33554432n +
    BigInt(witness.birthMonth) * 131072n +
    BigInt(witness.birthDay) * 512n +
    BigInt(witness.gender) * 2n +
    BigInt(witness.isBirthBC);
  return poseidon4([1002n, nameSecret, birthGender, suite]);
}

export function buildLineageFixture({
  heirNames = ["First Heir"],
  heirIndex = 0,
  rootIsMother = false,
  suiteId = 1n,
} = {}) {
  const identityFields = {
    gender: 2,
    birthYear: 1960,
    birthMonth: 5,
    birthDay: 17,
    isBirthBC: false,
  };
  const heirs = heirNames.map((fullName) =>
    computeIdentityFromDerivedSecret({
      identity: { ...identityFields, fullName },
      identitySuiteId: 1,
      derivedSecretField: 333333n,
    }),
  );
  const heir = heirs[heirIndex];
  const parentsDigest = computeLineageParentsDigest({
    fatherIdentityCommitment: ROOT_IDENTITY_COMMITMENT,
    motherIdentityCommitment: SPOUSE_IDENTITY_COMMITMENT,
  });
  const leaves = heirs.map(({ nameField, derivedSecretField }) =>
    computeLineageEndorsementLeaf({
      identityCommitment: computeFixtureIdentityCommitment({
        ...identityFields,
        nameField,
        derivedSecretField,
        suiteId,
      }),
      parentsDigest,
      versionIndex: HEIR_VERSION_INDEX,
      endorser: ENDORSER,
      writtenAt: WRITTEN_AT,
    }),
  );
  const endorsementTree = createLineageTree([101n, ...leaves, 303n, 0n, 505n]);
  const trustedTree = createLineageTree([
    computeLineageTrustedLeaf({
      rootIdentityCommitment: SPOUSE_IDENTITY_COMMITMENT,
      rootVersionIndex: 1,
      account: "0x3333333333333333333333333333333333333333",
    }),
    computeLineageTrustedLeaf({
      rootIdentityCommitment: rootIsMother ? SPOUSE_IDENTITY_COMMITMENT : ROOT_IDENTITY_COMMITMENT,
      rootVersionIndex: ROOT_VERSION_INDEX,
      account: ENDORSER,
    }),
    707n,
  ]);
  const endorsementProof = buildLineageMerkleProof(endorsementTree, 1 + heirIndex);
  const trustedProof = buildLineageMerkleProof(trustedTree, 1);
  return {
    witness: {
      endorsementRoot: decimal(endorsementProof.root),
      trustedRoot: decimal(trustedProof.root),
      nameField: decimal(heir.nameField),
      derivedSecretField: decimal(heir.derivedSecretField),
      isBirthBC: "0",
      birthYear: decimal(identityFields.birthYear),
      birthMonth: decimal(identityFields.birthMonth),
      birthDay: decimal(identityFields.birthDay),
      gender: decimal(identityFields.gender),
      suiteId: decimal(suiteId),
      versionIndex: decimal(HEIR_VERSION_INDEX),
      fatherIdentityCommitment: decimal(ROOT_IDENTITY_COMMITMENT),
      motherIdentityCommitment: decimal(SPOUSE_IDENTITY_COMMITMENT),
      rootIsMother: rootIsMother ? "1" : "0",
      endorser: decimal(BigInt(ENDORSER)),
      writtenAt: decimal(WRITTEN_AT),
      endorsementDepth: decimal(endorsementProof.depth),
      endorsementIndex: decimal(endorsementProof.index),
      endorsementSiblings: endorsementProof.siblings.map(decimal),
      rootVersionIndex: decimal(ROOT_VERSION_INDEX),
      trustedDepth: decimal(trustedProof.depth),
      trustedIndex: decimal(trustedProof.index),
      trustedSiblings: trustedProof.siblings.map(decimal),
      eligibleFrom: "1762960000",
    },
  };
}
