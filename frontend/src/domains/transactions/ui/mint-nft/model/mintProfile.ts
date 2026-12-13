import { buildMintProfile } from "@deepfamily/protocol-core";
import { safeCanonicalizeFullName } from "../../../../../shared/identity/fullName";
import type { MintNFTFormValues, MintPersonInfo, MintProfile } from "./mintNftTypes";

export const IDENTITY_FIELDS = [
  "fullName",
  "gender",
  "birthYear",
  "birthMonth",
  "birthDay",
] as const;
export const SUPPLEMENT_FIELDS = [
  "birthPlace",
  "deathYear",
  "deathMonth",
  "deathDay",
  "deathPlace",
] as const;
export const MINT_FIELDS = [...IDENTITY_FIELDS, ...SUPPLEMENT_FIELDS] as const;
export type MintField = (typeof MINT_FIELDS)[number];

export const IDENTITY_MASK = (1 << IDENTITY_FIELDS.length) - 1;
export const ALL_MASK = (1 << MINT_FIELDS.length) - 1;

export function bitFor(field: MintField) {
  return 1 << MINT_FIELDS.indexOf(field);
}

// Explicit zero is a disclosed unknown. An untouched input is absent.
export function filledSupplementMask(draft: MintNFTFormValues) {
  return SUPPLEMENT_FIELDS.reduce((mask, field) => {
    const value = draft[field];
    return typeof value === "string" && !value.trim() ? mask : mask | bitFor(field);
  }, 0);
}

export type MintPublication = {
  profile: MintProfile;
  avatar: string;
  storyTitle: string;
  story: string;
};

// Use precisely the same projection for preview, proving and transaction assembly.
// Never spread the identity form (or the private supplement draft) into a public DTO.
export function mintPublication(person: MintPersonInfo, draft: MintNFTFormValues): MintPublication {
  const profile = buildMintProfile({
    nickname: draft.nickname,
    disclosureMask: draft.disclosureMask & (IDENTITY_MASK | filledSupplementMask(draft)),
    identity: {
      fullName: safeCanonicalizeFullName(person.fullName),
      gender: person.gender,
      isBirthBC: person.isBirthBC,
      birthYear: person.birthYear,
      birthMonth: person.birthMonth,
      birthDay: person.birthDay,
    },
    supplement: {
      birthPlace: draft.birthPlace,
      isDeathBC: draft.isDeathBC,
      deathYear: Number(draft.deathYear || 0),
      deathMonth: Number(draft.deathMonth || 0),
      deathDay: Number(draft.deathDay || 0),
      deathPlace: draft.deathPlace,
    },
  });
  return {
    profile,
    avatar: draft.avatarAccepted ? draft.avatar : "0x",
    storyTitle: draft.publishStory ? draft.storyTitle : "",
    story: draft.publishStory ? draft.story : "",
  };
}
