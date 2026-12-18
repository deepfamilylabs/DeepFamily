import { describe, expect, it } from "vitest";
import { birthDateString, deathDateString, genderText, nftDisplayName, nftLifeFacts } from "./graph";
import { parseNftProfile } from "./personDetailParsers";

const identity = ["Ada", 0, true, 432, 3, 15];
const supplement = ["London", false, 400, 5, 18, "Paris"];

describe("NFT profile disclosure", () => {
  it("excludes hidden values even when a response contains non-empty fields", () => {
    const profile = parseNftProfile(["", 0n, identity, supplement]);
    expect(Object.values(profile).filter(value => value !== undefined)).toEqual([0]);
    expect(nftDisplayName(profile, 42)).toBe("#42");
    expect(birthDateString(profile)).toBe("");
    expect(deathDateString(profile)).toBe("");
  });

  it("reads the optional portrait independently of identity disclosure", () => {
    expect(parseNftProfile(["", 0n, identity, supplement, ["", "", 0n, 0n]]).hasAvatar).toBe(false);
    expect(parseNftProfile({ disclosureMask: 0n, avatar: { payloadLength: 123n } }).hasAvatar).toBe(true);
    expect(parseNftProfile({ disclosureMask: 0n }).hasAvatar).toBeUndefined();
  });

  it("prefers the full name only when disclosed on the current NFT", () => {
    const profile = parseNftProfile({ nickname: "小鱼", disclosureMask: 1n, identity, supplement });
    expect(profile.fullName).toBe("Ada");
    expect(profile.nickname).toBe("小鱼");
    expect(nftDisplayName(profile, 42)).toBe("Ada");
    expect(nftDisplayName({ ...profile, nickname: undefined }, 42)).toBe("Ada");
    const hidden = parseNftProfile({ nickname: "小鱼", disclosureMask: 0n, identity, supplement });
    expect(nftDisplayName(hidden, 42)).toBe("小鱼");
    expect(nftDisplayName({ ...profile, disclosureMask: 0 }, 42)).toBe("小鱼");
    expect(nftDisplayName({ ...profile, disclosureMask: 0, nickname: "" }, 42)).toBe("#42");
  });

  it("distinguishes disclosed zero from an undisclosed gender", () => {
    const profile = parseNftProfile(["", 2n, identity, supplement]);
    expect(profile.gender).toBe(0);
    expect(genderText(profile.gender, (_, fallback) => fallback ?? "")).toBe("Unknown");
    expect(genderText(undefined, (_, fallback) => fallback ?? "")).toBe("");
  });

  it("distinguishes disclosed unknowns from hidden components on detail screens", () => {
    expect(nftLifeFacts({ birthYear: 1931, birthMonth: 0, deathPlace: "" }, "未知")).toEqual({
      birth: "1931-未知",
      death: "未知",
    });
    expect(nftLifeFacts({ deathYear: 0, deathDay: 0 }, "未知")).toEqual({
      birth: "",
      death: "未知",
    });
    expect(nftLifeFacts({}, "未知")).toEqual({ birth: "", death: "" });
  });

  it("keeps month-only and day-only dates unambiguous and hides the era", () => {
    const profile = parseNftProfile(["", 8n | 256n, identity, supplement]);
    expect(birthDateString(profile)).toBe("····-03");
    expect(deathDateString(profile)).toBe("····-··-18");
    expect(profile.isBirthBC).toBeUndefined();
    expect(profile.isDeathBC).toBeUndefined();
  });

  it("shows disclosed date components and places independently", () => {
    const profile = parseNftProfile(["", 4n | 16n | 32n | 64n | 128n | 512n, identity, supplement]);
    expect(birthDateString(profile)).toBe("BC 432-··-15");
    expect(deathDateString(profile)).toBe("400-05");
    expect(profile.birthPlace).toBe("London");
    expect(profile.deathPlace).toBe("Paris");
  });

  it.each([-1, 1024, undefined, 0.5])("rejects invalid mask %s", mask => {
    expect(() => parseNftProfile(["", mask, identity, supplement])).toThrow("Invalid NFT disclosure mask");
  });
});
