import assert from "node:assert/strict";
import test from "node:test";
import { keccak256 } from "ethers";
import {
  SNARK_SCALAR_FIELD,
  buildMintProfile,
  computeMintDisclosureFields,
  computeMintContextField,
  computeNameField,
  mintBirthCutoff,
  isValidPartialDate,
  packBirthGenderField,
} from "../index.js";

const identity = {
  fullName: "Private identity",
  gender: 231,
  isBirthBC: true,
  birthYear: 1789,
  birthMonth: 11,
  birthDay: 29,
  derivedSecretField: "never expose",
};
const supplement = {
  birthPlace: "Private birthplace",
  isDeathBC: true,
  deathYear: 1721,
  deathMonth: 3,
  deathDay: 16,
  deathPlace: "Private death place",
  story: "never copy",
};
const witness = {
  nameField: computeNameField(identity.fullName),
  packedBirthGenderField: packBirthGenderField(identity),
  mintContext: 9876n,
  birthCutoff: 20080322,
};

test("all 1024 choices produce only the selected public fields, including era with year", () => {
  for (let mask = 0; mask < 1024; mask++) {
    const publicInfo = buildMintProfile({ identity, supplement, disclosureMask: mask });
    assert.deepEqual(publicInfo, {
      nickname: "",
      disclosureMask: mask,
      identity: {
        fullName: mask & 1 ? identity.fullName : "",
        gender: mask & 2 ? identity.gender : 0,
        isBirthBC: Boolean(mask & 4),
        birthYear: mask & 4 ? identity.birthYear : 0,
        birthMonth: mask & 8 ? identity.birthMonth : 0,
        birthDay: mask & 16 ? identity.birthDay : 0,
      },
      supplement: {
        birthPlace: mask & 32 ? supplement.birthPlace : "",
        isDeathBC: Boolean(mask & 64),
        deathYear: mask & 64 ? supplement.deathYear : 0,
        deathMonth: mask & 128 ? supplement.deathMonth : 0,
        deathDay: mask & 256 ? supplement.deathDay : 0,
        deathPlace: mask & 512 ? supplement.deathPlace : "",
      },
    });
  }
});

test("the four disclosure fields match the public projection for all 1024 masks", () => {
  for (let disclosureMask = 0; disclosureMask < 1024; disclosureMask++) {
    const { identity: visible } = buildMintProfile({ identity, disclosureMask });
    const packed = packBirthGenderField({ ...visible, fullName: "unused" });
    assert.deepEqual(computeMintDisclosureFields({ ...witness, disclosureMask }), {
      packedDisclosureParams:
        1003n + (BigInt(disclosureMask) << 16n) + (BigInt(witness.birthCutoff) << 26n),
      disclosedNameField: visible.fullName ? computeNameField(visible.fullName) : 0n,
      packedDisclosedBirthGender: packed,
      mintContextField: witness.mintContext,
    });
  }
});

test("hidden values never affect disclosure fields, explicit zero and hidden stay distinct", () => {
  const hidden = { ...witness, disclosureMask: 0 };
  const fields = computeMintDisclosureFields(hidden);
  const zeros = { ...hidden, nameField: 0n, packedBirthGenderField: 0n };
  assert.deepEqual(computeMintDisclosureFields(zeros), fields);
  for (const patch of [
    { disclosureMask: 2 },
    { disclosureMask: 512 },
    { birthCutoff: hidden.birthCutoff - 1 },
    { mintContext: hidden.mintContext + 1n },
  ]) {
    assert.notDeepEqual(computeMintDisclosureFields({ ...zeros, ...patch }), fields);
  }
  for (const patch of [
    { disclosureMask: 1024 },
    { disclosureMask: -1 },
    { birthCutoff: 2 ** 32 },
    { mintContext: SNARK_SCALAR_FIELD },
    { packedBirthGenderField: 1n << 41n },
  ]) {
    assert.throws(() => computeMintDisclosureFields({ ...hidden, ...patch }));
  }
});

test("context binds chain, deployment, version and every public content source", () => {
  const profile = buildMintProfile({ identity, supplement, disclosureMask: 33, nickname: "Muse" });
  const input = {
    chainId: 31337,
    contractAddress: "0x1111111111111111111111111111111111111111",
    versionIndex: 5,
    profile,
    avatar: "0x",
    storyPayloadHash: keccak256("0x"),
  };
  const context = computeMintContextField(input);
  for (const patch of [
    { chainId: 1 },
    { contractAddress: "0x2222222222222222222222222222222222222222" },
    { versionIndex: 6 },
    { profile: { ...profile, nickname: "New name" } },
    { profile: { ...profile, supplement: { ...profile.supplement, birthPlace: "Other" } } },
    { avatar: "0x1234" },
    { storyPayloadHash: keccak256("0x1234") },
  ]) {
    assert.notEqual(computeMintContextField({ ...input, ...patch }), context);
  }
});

test("adult cutoff uses UTC at midnight, with the same leap-day rule as the contract", () => {
  assert.equal(mintBirthCutoff(Date.UTC(2024, 1, 29) / 1000), 20060229);
  assert.equal(mintBirthCutoff(Date.UTC(2026, 0, 1) / 1000 - 1), 20071231);
  assert.equal(mintBirthCutoff(Date.UTC(2026, 0, 1) / 1000), 20080101);
});

test("profile enforces byte limits after trimming, while ignoring hidden supplements", () => {
  assert.equal(buildMintProfile({ identity, nickname: "  昵称  " }).nickname, "昵称");
  assert.throws(() => buildMintProfile({ identity, nickname: "云".repeat(43) }));
  assert.throws(() => buildMintProfile({ identity, disclosureMask: 1024 }));
  const invalid = { birthPlace: "x".repeat(257) };
  assert.throws(() => buildMintProfile({ identity, supplement: invalid, disclosureMask: 32 }));
  assert.equal(buildMintProfile({ identity, supplement: invalid }).supplement.birthPlace, "");
});

test("validates public partial dates without inferring a hidden year", () => {
  for (const [year, month, day, bc, expected] of [
    [2000, 2, 29, false, true],
    [1900, 2, 29, false, false],
    [0, 2, 29, false, true],
    [0, 2, 30, false, false],
    [1, 2, 29, true, true],
    [4, 2, 29, true, false],
    [2001, 0, 31, false, true],
    [2001, 11, 31, false, false],
    [2001, 4, 0, false, true],
  ])
    assert.equal(isValidPartialDate(year, month, day, bc), expected);
  const invalid = { deathYear: 2001, deathMonth: 2, deathDay: 29 };
  assert.throws(
    () => buildMintProfile({ identity, disclosureMask: 448, supplement: invalid }),
    /death date/,
  );
  assert.equal(
    buildMintProfile({ identity, disclosureMask: 384, supplement: invalid }).supplement.deathYear,
    0,
  );
});
