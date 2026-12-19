import { describe, expect, it, vi } from "vitest";
import type { ParsedVersionDetails } from "./personDetailParsers";
import {
  applyNodeDataBackfills,
  applyNodeEnrichmentPatches,
  buildNftDetailsPatch,
  buildVersionDetailsPatch,
  fetchNodeEnrichmentBatch,
  hasVersionDetailFields,
  isVersionDetailsFresh,
  planNodeEnrichmentSlice,
} from "./nodeEnrichment";

describe("nodeEnrichment patch builders", () => {
  it("builds version-details patch with parent references", () => {
    const patch = buildVersionDetailsPatch({
      id: "0xabc-v-2",
      original: { h: "0xabc", v: 2 },
      parsed: {
        version: {
          fatherHash: "0xfather",
          motherHash: "0xmother",
          fatherVersionIndex: "1",
          motherVersionIndex: "1",
          addedBy: "0xadder",
          timestamp: 123,
        },
        endorsementCount: 9,
        latestTokenId: "42", pinnedTokenId: "0", isPinned: false, isMinted: true, displayTokenId: "42",
      },
      current: {
        personHash: "0xabc",
        versionIndex: 2,
        id: "0xabc-v-2",
      },
      versionDetailsFetchedAt: 999,
    });

    expect(patch.fatherHash).toBe("0xfather");
    expect(patch.fatherVersionIndex).toBe("1");
    expect(patch.endorsementCount).toBe(9);
    expect(patch.tokenId).toBe("42");
    expect(patch.versionDetailsFetchedAt).toBe(999);
  });

  it("builds nft patch preserving existing fields when nft details omit them", () => {
    const patch = buildNftDetailsPatch({
      current: {
        personHash: "0xabc",
        versionIndex: 2,
        id: "0xabc-v-2",
        fatherHash: "0xfather",
      },
      tokenId: "42",
      nftRet: {
        personHash: "0xabc",
        versionIndex: 2,
        version: {},
        core: { fullName: "Alice", hasAvatar: true },
        endorsementCount: 7,
      },
      storyMetadata: {
        totalRecords: 0,
        totalPayloadLength: 0,
        isSealed: false,
        lastUpdateTime: 0,
        recordsHead: "",
      },
    });

    expect(patch.fatherHash).toBe("0xfather");
    // NFT enrichment is a selective patch. Applying it must leave private,
    // locally unlocked metadata untouched instead of copying a stale snapshot.
    expect(patch).not.toHaveProperty("tag");
    expect(patch.fullName).toBe("Alice");
    expect(patch.hasAvatar).toBe(true);
    expect(patch.tokenId).toBe("42");
  });
});

describe("nodeEnrichment fetchNodeEnrichmentBatch", () => {
  it("ignores a version read that started before the tree refreshed to a newer mint", async () => {
    const id = "0xabc-v-2";
    const latest = {
      id,
      personHash: "0xabc",
      versionIndex: 2,
      tokenId: "89",
      fullName: "Latest submission",
      versionDetailsFetchedAt: 200,
    };
    let resolveVersion!: (value: ParsedVersionDetails) => void;
    const earlierVersion = new Promise<ParsedVersionDetails>((resolve) => {
      resolveVersion = resolve;
    });
    const clock = vi.spyOn(Date, "now").mockReturnValue(100);
    try {
      const pending = fetchNodeEnrichmentBatch({
        targets: [{ h: "0xabc", v: 2 }],
        api: {
          readNodes: async () => [{ version: await earlierVersion, core: { fullName: "Older submission" } }],
        },
        getCurrentNode: () => latest,
      });
      clock.mockReturnValue(300);
      resolveVersion({ version: {}, endorsementCount: 1, latestTokenId: "88", pinnedTokenId: "0", isPinned: false, isMinted: true, displayTokenId: "88" });
      const { patches } = await pending;

      expect(applyNodeEnrichmentPatches({ [id]: latest }, patches)[id]).toBe(latest);
    } finally {
      clock.mockRestore();
    }
  });

  const targets = [{ h: "0xabc", v: 2 }, { h: "0xdef", v: 3 }];
  const version = { version: {}, endorsementCount: 1, latestTokenId: "88", pinnedTokenId: "0", isPinned: false, isMinted: true, displayTokenId: "88" };

  it("merges the batch without overwriting previously verified biography data", async () => {
    const readNodes = vi.fn(async () => [{ version, core: { fullName: "Ada" } }]);
    const current = { id: "0xabc-v-2", personHash: "0xabc", versionIndex: 2, tokenId: "88", nftPublicStory: "Stored" };
    const { patches } = await fetchNodeEnrichmentBatch({
      targets: targets.slice(0, 1), api: { readNodes }, getCurrentNode: () => current,
    });
    expect(readNodes).toHaveBeenCalledOnce();
    expect(applyNodeEnrichmentPatches({ [current.id]: current }, patches)[current.id]).toMatchObject({
      tokenId: "88", fullName: "Ada", nftPublicStory: "Stored", endorsementCount: 1,
    });
  });

  it("skips NFT enrichment for the same NFT with all fields hidden", async () => {
    const { patches } = await fetchNodeEnrichmentBatch({
      targets: targets.slice(0, 1),
      api: { readNodes: async ([pair], needs) => {
        expect(needs(pair, "88")).toBe(false);
        return [{ version }];
      } },
      getCurrentNode: () => ({ id: "0xabc-v-2", personHash: "0xabc", versionIndex: 2, tokenId: "88", disclosureMask: 0, hasAvatar: false }),
    });
    expect(patches).toHaveLength(1);
  });

  it("keeps the version and permits retry when a profile fails", async () => {
    const error = new Error("Unavailable");
    const { patches, nftErrors } = await fetchNodeEnrichmentBatch({
      targets,
      api: { readNodes: async () => [{ version, error }, { version, core: { fullName: "Ada" } }] },
      getCurrentNode: () => undefined,
    });
    expect(nftErrors).toEqual([{ id: "0xabc-v-2", error }]);
    expect(patches[0].patch).toMatchObject({ tokenId: "88", profileUnavailable: true });
    expect(patches[2].patch.fullName).toBe("Ada");
  });
});

describe("nodeEnrichment planning helpers", () => {
  it("checks version detail presence and freshness", () => {
    expect(hasVersionDetailFields(undefined)).toBe(false);
    expect(
      hasVersionDetailFields({
        personHash: "0xabc",
        versionIndex: 1,
        id: "0xabc-v-1",
        endorsementCount: 1,
        tokenId: "9",
      }),
    ).toBe(true);
    expect(
      isVersionDetailsFresh(
        {
          personHash: "0xabc",
          versionIndex: 1,
          id: "0xabc-v-1",
          endorsementCount: 1,
          tokenId: "9",
          versionDetailsFetchedAt: Date.now(),
        },
        60_000,
      ),
    ).toBe(true);
  });

  it("refreshes old cached profiles once to learn whether they have portraits", () => {
    const node = {
      id: "0xabc-v-1", personHash: "0xabc", versionIndex: 1,
      endorsementCount: 1, tokenId: "9", disclosureMask: 0, versionDetailsFetchedAt: Date.now(),
    };
    expect(isVersionDetailsFresh(node, 60_000)).toBe(false);
    expect(isVersionDetailsFresh({ ...node, hasAvatar: false }, 60_000)).toBe(true);
  });

  it("refetches explicitly invalidated details despite a recent persisted copy", () => {
    const node = {
      id: "0xabc-v-1" as const, personHash: "0xabc", versionIndex: 1,
      endorsementCount: 1, tokenId: "4", versionDetailsFetchedAt: 0,
    };
    expect(isVersionDetailsFresh(node, 0)).toBe(false);
    const slice = [{ h: "0xabc", v: 1 }];
    expect(planNodeEnrichmentSlice({
      slice,
      snapshot: { [node.id]: { ...node, versionDetailsFetchedAt: Date.now() } },
      currentNodes: { [node.id]: node },
      versionDetailsTtlMs: 60_000,
    })).toEqual({ targets: slice, backfills: {} });
  });

  it("plans targets and backfills from a persisted snapshot", () => {
    const plan = planNodeEnrichmentSlice({
      slice: [
        { h: "0xaaa", v: 1 },
        { h: "0xbbb", v: 2 },
      ],
      snapshot: {
        "0xaaa-v-1": {
          personHash: "0xaaa",
          versionIndex: 1,
          id: "0xaaa-v-1",
          endorsementCount: 1,
          tokenId: "11",
          versionDetailsFetchedAt: Date.now(),
        },
      },
      currentNodes: {},
      versionDetailsTtlMs: 60_000,
    });

    expect(plan.targets).toEqual([{ h: "0xbbb", v: 2 }]);
    expect(plan.backfills["0xaaa-v-1"]?.tokenId).toBe("11");
  });

  it("clears previous public details when a hidden NFT replaces a token", () => {
    const id = "0xaaa-v-1";
    const key = { id, personHash: "0xaaa", versionIndex: 1 };
    const old = {
      ...key, tokenId: "11", disclosureMask: 1, fullName: "Ada", nickname: "A",
      hasAvatar: true, nftPublicStory: "old story",
    };
    const hidden = { ...key, endorsementCount: 2, tokenId: "12", disclosureMask: 0 };
    const initial = { [id]: old };
    for (const next of [
      applyNodeDataBackfills(initial, { [id]: hidden }),
      applyNodeEnrichmentPatches(initial, [{ id, patch: hidden }]),
    ]) {
      expect(next[id]).toMatchObject({
        tokenId: "12", disclosureMask: 0, fullName: undefined, nickname: undefined,
        hasAvatar: undefined, nftPublicStory: undefined,
      });
      expect(applyNodeEnrichmentPatches(next, [{ id, patch: old, forTokenId: "11" }])).toBe(next);
    }
  });

  it("applies backfills and enrichment patches without clobbering ids", () => {
    const withBackfill = applyNodeDataBackfills(
      {
        "0xaaa-v-1": {
          personHash: "0xaaa",
          versionIndex: 1,
          id: "0xaaa-v-1",
        },
      },
      {
        "0xaaa-v-1": {
          personHash: "0xaaa",
          versionIndex: 1,
          id: "0xaaa-v-1",
          endorsementCount: 2,
          tokenId: "10",
        },
      },
    );

    expect(withBackfill["0xaaa-v-1"]).toMatchObject({
      id: "0xaaa-v-1",
      endorsementCount: 2,
      tokenId: "10",
    });

    const withPatches = applyNodeEnrichmentPatches(withBackfill, [
      {
        id: "0xaaa-v-1",
        patch: { fullName: "Alice" },
      },
    ]);
    expect(withPatches["0xaaa-v-1"]).toMatchObject({
      fullName: "Alice",
      id: "0xaaa-v-1",
    });
  });
});
