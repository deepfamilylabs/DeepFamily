import { describe, expect, it, vi } from "vitest";
import { runTreeBuildSession } from "./treeTraversalOrchestrator";

describe("treeBuildSession", () => {
  it("runs a strict traversal and emits node/edge snapshots", async () => {
    const strictEntries: Record<string, { childIds: string[]; fetchedAt: number }> = {
      "0xaaa-v-1": { childIds: ["0xbbb-v-1", "0xccc-v-1"], fetchedAt: Date.now() },
      "0xbbb-v-1": { childIds: [], fetchedAt: Date.now() },
      "0xccc-v-1": { childIds: [], fetchedAt: Date.now() },
    };
    const nodeSnapshots: Array<Record<string, any>> = [];
    const strictSnapshots: Array<Record<string, any>> = [];
    const progress = vi.fn();

    const result = await runTreeBuildSession({
      rootId: "0xaaa-v-1",
      traversal: "bfs",
      childrenMode: "strict",
      strictIncludeUnversionedChildren: false,
      hardNodeLimit: 10,
      getCurrentNodes: () => ({}),
      getCurrentEdgesStrict: () => ({}),
      getCurrentEdgesUnion: () => ({}),
      loadChildrenStrict: vi.fn(
        async (nodeId: string) => strictEntries[nodeId] ?? { childIds: [], fetchedAt: Date.now() },
      ),
      loadChildrenUnion: vi.fn(),
      checkAbort: vi.fn(),
      onCommitNodes: (snapshot) => nodeSnapshots.push(snapshot),
      onCommitEdgesStrict: (snapshot) => strictSnapshots.push(snapshot),
      onProgress: progress,
      flushBatchSize: 2,
      now: (() => {
        let tick = 0;
        return () => {
          tick += 100;
          return tick;
        };
      })(),
    });

    expect(result.visitedIds).toEqual(["0xaaa-v-1", "0xbbb-v-1", "0xccc-v-1"]);
    expect(result.progress).toEqual({ created: 3, visited: 3, depth: 2 });
    expect(progress).toHaveBeenCalled();

    const mergedNodes = Object.assign({}, ...nodeSnapshots);
    expect(Object.keys(mergedNodes)).toEqual(["0xaaa-v-1", "0xbbb-v-1", "0xccc-v-1"]);

    // Later nodes can reuse edges, so they are committed during the build and not only at its end.
    expect(strictSnapshots.length).toBeGreaterThan(1);
    const mergedStrict = Object.assign({}, ...strictSnapshots);
    expect(mergedStrict["0xaaa-v-1"]?.childIds).toEqual(["0xbbb-v-1", "0xccc-v-1"]);
  });

  it("skips nodes and descendants that are not visible", async () => {
    const strictEntries: Record<string, { childIds: string[]; fetchedAt: number }> = {
      "0xaaa-v-1": { childIds: ["0xbbb-v-1", "0xccc-v-1"], fetchedAt: Date.now() },
      "0xbbb-v-1": { childIds: ["0xddd-v-1"], fetchedAt: Date.now() },
      "0xccc-v-1": { childIds: [], fetchedAt: Date.now() },
      "0xddd-v-1": { childIds: [], fetchedAt: Date.now() },
    };
    const loadChildrenStrict = vi.fn(
      async (nodeId: string) => strictEntries[nodeId] ?? { childIds: [], fetchedAt: Date.now() },
    );

    const result = await runTreeBuildSession({
      rootId: "0xaaa-v-1",
      traversal: "bfs",
      childrenMode: "strict",
      strictIncludeUnversionedChildren: false,
      hardNodeLimit: 10,
      getCurrentNodes: () => ({}),
      getCurrentEdgesStrict: () => ({}),
      getCurrentEdgesUnion: () => ({}),
      loadChildrenStrict,
      loadChildrenUnion: vi.fn(),
      isNodeVisible: vi.fn(async (nodeId: string) => nodeId !== "0xbbb-v-1"),
      checkAbort: vi.fn(),
    });

    expect(result.visitedIds).toEqual(["0xaaa-v-1", "0xccc-v-1"]);
    expect(loadChildrenStrict).toHaveBeenCalledWith("0xaaa-v-1");
    expect(loadChildrenStrict).toHaveBeenCalledWith("0xccc-v-1");
    expect(loadChildrenStrict).not.toHaveBeenCalledWith("0xbbb-v-1");
    expect(loadChildrenStrict).not.toHaveBeenCalledWith("0xddd-v-1");
  });
});
