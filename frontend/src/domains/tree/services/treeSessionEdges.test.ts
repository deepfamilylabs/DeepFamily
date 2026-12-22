import { describe, expect, it, vi } from "vitest";
import { createTreeSessionEdgeLoaders } from "./treeSessionEdges";

describe("treeSessionEdges", () => {
  it("loads strict and union children with total version hooks", async () => {
    const onTotalVersions = vi.fn();
    const onStrictFetched = vi.fn();
    const onUnionFetched = vi.fn();

    const { loadChildrenStrict, loadChildrenUnion } = createTreeSessionEdgeLoaders({
      api: {
        listChildrenStrictAll: vi.fn(async () => ["0xbbb-v-1"]),
        listChildrenUnionAll: vi.fn(async (_parentHash, options) => {
          options.onTotalVersions?.(2);
          return {
            childIds: ["0xccc-v-1"],
            totalVersions: 2,
          };
        }),
      },
      childrenPageLimit: 50,
      checkAbort: vi.fn(),
      onStrictFetched,
      onUnionFetched,
      onTotalVersions,
    });

    expect(await loadChildrenStrict("0xaaa-v-1")).toMatchObject({
      childIds: ["0xbbb-v-1"],
      totalCount: 1,
    });
    expect(await loadChildrenUnion("0xaaa")).toMatchObject({
      childIds: ["0xccc-v-1"],
      totalVersions: 2,
    });
    expect(onTotalVersions).toHaveBeenCalledWith("0xaaa", 2);
    expect(onStrictFetched).toHaveBeenCalled();
    expect(onUnionFetched).toHaveBeenCalled();
  });
});
