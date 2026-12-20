import { describe, expect, it } from "vitest";
import {
  endorsementTarget,
  hasEndorsedVersion,
  pickBestVersionIndex,
  versionStatsPage,
  versionTokens,
} from "./versionView";
import { preferredPersonVersion } from "./personVersionSelection";

describe("version views", () => {
  it("keeps the latest mint, display choice and actual endorsement independent", () => {
    const latest = (1n << 64n) - 1n;
    expect(versionTokens(latest, 7n)).toEqual({
      latestTokenId: String(latest),
      pinnedTokenId: "7",
      displayTokenId: "7",
      isPinned: true,
      isMinted: true,
    });
    expect(versionTokens(latest, 0n)).toMatchObject({
      displayTokenId: String(latest),
      isPinned: false,
    });
    expect(versionTokens(0n, 0n)).toMatchObject({
      isMinted: false,
      isPinned: false,
      displayTokenId: "0",
    });
    expect(hasEndorsedVersion(0n, 0)).toBe(false);
    expect(hasEndorsedVersion(undefined, 1)).toBe(false);
    expect(hasEndorsedVersion(1, undefined)).toBe(false);
    expect(hasEndorsedVersion(2n, 1)).toBe(false);
    expect(hasEndorsedVersion(2n, 2)).toBe(true);
    expect(endorsementTarget("0")).toEqual({ kind: "contributor" });
    expect(endorsementTarget(6n)).toEqual({ kind: "nft", tokenId: "6" });
  });

  it("breaks ties numerically even when counts come from different representations", () => {
    const tied = [
      { versionIndex: 9, endorsementCount: 7 },
      { versionIndex: 2, endorsementCount: "7" },
    ];
    expect(pickBestVersionIndex(tied)).toBe(2);
    expect(pickBestVersionIndex(tied.reverse())).toBe(2);
    expect(
      preferredPersonVersion(
        tied.map((row) => ({
          ...row,
          latestTokenId: "0",
          isMinted: false,
          addedBy: "0x0",
          timestamp: 1,
        })),
      )?.versionIndex,
    ).toBe(2);
    expect(
      pickBestVersionIndex([
        { versionIndex: 1, endorsementCount: "9007199254740992" },
        { versionIndex: 2, endorsementCount: "9007199254740993" },
      ]),
    ).toBe(2);
    expect(pickBestVersionIndex([])).toBeNull();
  });

  it("rejects a missing pin instead of treating it as an unpinned version", () => {
    const partial = { versionIndex: 1, endorsementCount: 1, latestTokenId: 1, tokenCount: 1 };
    // @ts-expect-error Truncated RPC response is missing the pin.
    expect(() => versionStatsPage({ items: [partial] })).toThrow("Incomplete version stats");
  });
});
