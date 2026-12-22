import { describe, expect, it } from "vitest";
import { removeStrictEdges, removeUnionEdges, zeroVersionDetailFetchTimes } from "./treeEdgeState";

describe("treeEdgeState", () => {

  it("removes invalidated edge cache entries", () => {
    expect(
      removeUnionEdges(
        { "0xaaa": { childIds: [], fetchedAt: 1 }, "0xbbb": { childIds: [], fetchedAt: 1 } },
        ["0xaaa"],
      ),
    ).toEqual({ "0xbbb": { childIds: [], fetchedAt: 1 } });

    expect(
      removeStrictEdges({
        edgesStrict: {
          "0xaaa-v-1": { childIds: [], fetchedAt: 1 },
          "0xbbb-v-2": { childIds: [], fetchedAt: 1 },
        },
        strictKeys: ["0xaaa-v-1"],
        strictPrefixes: ["0xbbb-v-"],
      }),
    ).toEqual({});
  });

  it("zeros fetched timestamps from version detail keys", () => {
    const out = zeroVersionDetailFetchTimes(
      {
        "0xaaa-v-1": {
          personHash: "0xaaa",
          versionIndex: 1,
          id: "0xaaa-v-1",
          versionDetailsFetchedAt: 123,
        },
        "0xaaa-v-2": { personHash: "0xaaa", versionIndex: 2, id: "0xaaa-v-2" },
      },
      ["vd:0xaaa:1", "vd:0xaaa:2"],
    );

    expect(out["0xaaa-v-1"]?.versionDetailsFetchedAt).toBe(0);
    expect(out["0xaaa-v-2"]?.versionDetailsFetchedAt).toBe(0);
  });
});
