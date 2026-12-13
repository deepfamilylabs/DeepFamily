import { describe, expect, it } from "vitest";
import { createMintNFTSchema } from "./mintNftSchema";
import type { MintNFTFormValues, MintNFTT } from "./mintNftTypes";
import { ALL_MASK, IDENTITY_MASK, bitFor, mintPublication } from "./mintProfile";

const schema = createMintNFTSchema(((_key: string, fallback: string) => fallback) as MintNFTT);
const person = {
  fullName: "Ada Lovelace",
  birthYear: 1815,
  birthMonth: 12,
  birthDay: 10,
  isBirthBC: false,
  gender: 0,
};
const draft: MintNFTFormValues = {
  nickname: "",
  disclosureMask: ALL_MASK,
  avatar: "0x",
  avatarAccepted: false,
  birthPlace: " ",
  isDeathBC: false,
  deathYear: "",
  deathMonth: "",
  deathDay: "",
  deathPlace: "",
  publishStory: false,
  storyTitle: "",
  story: "",
};

describe("mint publication", () => {
  it("omits blank supplements but preserves a deliberately disclosed unknown", () => {
    expect(mintPublication(person, draft).profile.disclosureMask).toBe(IDENTITY_MASK);
    const { profile } = mintPublication(person, { ...draft, deathYear: 0 });
    expect(profile.disclosureMask).toBe(IDENTITY_MASK | bitFor("deathYear"));
    expect(profile.supplement.deathYear).toBe(0);
  });

  it("checks only the selected components of a partial death date", () => {
    const form = { ...draft, deathYear: 2001, deathMonth: 2, deathDay: 29 };
    const invalid = schema.safeParse(form);
    expect(invalid.success).toBe(false);
    expect(invalid.error?.issues[0]?.path).toEqual(["deathDay"]);
    const partial = { ...form, disclosureMask: bitFor("deathMonth") | bitFor("deathDay") };
    expect(schema.safeParse(partial).success).toBe(true);
    expect(mintPublication(person, partial).profile.supplement.deathYear).toBe(0);
    expect(schema.safeParse({ ...partial, deathDay: 30 }).success).toBe(false);
  });
});
