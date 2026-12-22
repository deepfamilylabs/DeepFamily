import { describe, expect, it, vi } from "vitest";
import { resolveTreeTraversalChildIds } from "./treeTraversalStep";

describe("treeTraversalStep", () => {
  it("reuses strict entries read earlier in the same build", async () => {
    const onStrictCacheHit = vi.fn();
    const loadChildrenStrict = vi.fn();
    const result = await resolveTreeTraversalChildIds({
      nodeId: "0xaaa-v-1",
      childrenMode: "strict",
      strictIncludeUnversionedChildren: true,
      edgesStrict: {
        "0xaaa-v-1": { childIds: ["0xbbb-v-1"], fetchedAt: 0 },
        "0xaaa-v-0": { childIds: ["0xccc-v-1"], fetchedAt: 0 },
      },
      edgesUnion: {},
      loadChildrenStrict,
      loadChildrenUnion: vi.fn(),
      onStrictCacheHit,
    });

    expect(result.childIds).toEqual(["0xbbb-v-1", "0xccc-v-1"]);
    expect(onStrictCacheHit).toHaveBeenCalledTimes(2);
    expect(loadChildrenStrict).not.toHaveBeenCalled();
  });

  it("loads and records union misses", async () => {
    const loadChildrenUnion = vi.fn(async () => ({
      childIds: ["0xbbb-v-1"],
      fetchedAt: Date.now(),
      totalVersions: 2,
    }));

    const result = await resolveTreeTraversalChildIds({
      nodeId: "0xaaa-v-1",
      childrenMode: "union",
      strictIncludeUnversionedChildren: false,
      edgesStrict: {},
      edgesUnion: {},
      loadChildrenStrict: vi.fn(),
      loadChildrenUnion,
      onUnionCacheMiss: vi.fn(),
    });

    expect(loadChildrenUnion).toHaveBeenCalledWith("0xaaa");
    expect(result.childIds).toEqual(["0xbbb-v-1"]);
    expect(result.unionUpserts["0xaaa"]?.totalVersions).toBe(2);
  });
});
