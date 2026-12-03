// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryCache } from "../../../shared/cache/QueryCache";
import {
  trustedEndorsementVisibilityKey,
  trustedEndorsersKey,
} from "../../../shared/cache/queryKeys";
import { makeNodeId, type NodeData, type NodeId } from "../../../shared/model";
import type { EdgeStoreStrict, EdgeStoreUnion } from "../model/treeStore";
import { useTreeCacheActions } from "./useTreeCacheActions";

const persistenceMocks = vi.hoisted(() => ({
  blobs: new Map<string, unknown>(),
  readBlob: vi.fn(),
  writeBlob: vi.fn(),
  deleteBlob: vi.fn(),
}));

vi.mock("../../../shared/cache/persistence", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/cache/persistence")>();
  return {
    ...actual,
    isIndexedDBSupported: () => true,
    readBlob: (...args: unknown[]) => persistenceMocks.readBlob(...args),
    writeBlob: (...args: unknown[]) => persistenceMocks.writeBlob(...args),
    deleteBlob: (...args: unknown[]) => persistenceMocks.deleteBlob(...args),
  };
});

function createTreeCacheActionsHarness(
  initialNodes: Record<string, NodeData> = {},
  options: { useIndexedDbCache?: boolean; storageNS?: string; api?: any } = {},
) {
  let nodesData = initialNodes;
  let edgesUnion: EdgeStoreUnion = {};
  let edgesStrict: EdgeStoreStrict = {};
  let reachableNodeIds: NodeId[] = [];
  const nodesDataRef = { current: nodesData };

  const queryCache = new QueryCache();
  const refresh = vi.fn();

  const setNodesData = vi.fn((updater: React.SetStateAction<Record<string, NodeData>>) => {
    nodesData = typeof updater === "function" ? updater(nodesData) : updater;
    nodesDataRef.current = nodesData;
  });
  const setEdgesUnion = vi.fn((updater: React.SetStateAction<EdgeStoreUnion>) => {
    edgesUnion = typeof updater === "function" ? updater(edgesUnion) : updater;
  });
  const setEdgesStrict = vi.fn((updater: React.SetStateAction<EdgeStoreStrict>) => {
    edgesStrict = typeof updater === "function" ? updater(edgesStrict) : updater;
  });
  const setReachableNodeIds = vi.fn((updater: React.SetStateAction<NodeId[]>) => {
    reachableNodeIds = typeof updater === "function" ? updater(reachableNodeIds) : updater;
  });

  const hook = renderHook(() =>
    useTreeCacheActions({
      api: options.api ?? null,
      contract: null,
      contractAddress: null,
      eventInterfaceRef: { current: null },
      queryCacheRef: { current: queryCache },
      nodesDataRef,
      edgesStrictRef: { current: edgesStrict },
      reachableNodeIdsRef: { current: reachableNodeIds },
      setNodesData,
      setEdgesUnion,
      setEdgesStrict,
      setReachableNodeIds,
      setProgress: vi.fn(),
      refresh,
      storageNS: options.storageNS ?? "test-tree",
      edgesUnionKey: "test-tree::edges.union.v1",
      edgesStrictKey: "test-tree::edges.strict.v1",
      useIndexedDbCache: options.useIndexedDbCache ?? false,
      childrenPageLimit: 200,
      totalVersionsTtlMs: 60_000,
    }),
  );

  return {
    hook,
    queryCache,
    refresh,
    get nodesData() {
      return nodesData;
    },
  };
}

describe("useTreeCacheActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    persistenceMocks.blobs.clear();
    persistenceMocks.readBlob.mockImplementation(async (key: string) => {
      return persistenceMocks.blobs.get(key) ?? null;
    });
    persistenceMocks.writeBlob.mockImplementation(async (key: string, value: unknown) => {
      persistenceMocks.blobs.set(key, value);
    });
    persistenceMocks.deleteBlob.mockImplementation(async (key: string) => {
      persistenceMocks.blobs.delete(key);
    });
    localStorage.clear();
    sessionStorage.clear();
  });

  it("refreshes the representative after minting and clears the previous NFT's biography", async () => {
    const personHash = `0x${"ab".repeat(32)}`;
    const id = makeNodeId(personHash, 2);
    const harness = createTreeCacheActionsHarness({ [id]: {
      id, personHash, versionIndex: 2, tokenId: "76", owner: "0xold", fullName: "Existing",
      nftPublicStory: "Old biography",
    } }, { api: {
      getVersionDetails: vi.fn(async () => ({ version: {}, tokenId: "78", endorsementCount: 2 })),
      getNFTDetails: vi.fn(async () => ({ core: { fullName: "New" }, version: {}, nftTokenURI: "ipfs://latest" })),
      getStoryMetadata: vi.fn(async () => ({ totalRecords: 0 })),
    } });

    await act(async () => {
      harness.hook.result.current.markVersionMinted({
        personHash,
        versionIndex: 2,
        tokenId: "77",
        receipt: { hash: "0xmint" },
      });
    });

    expect(harness.nodesData[makeNodeId(personHash, 2)]).toMatchObject({
      personHash,
      versionIndex: 2,
      id: makeNodeId(personHash, 2),
      tokenId: "78",
      fullName: "New",
      nftTokenURI: "ipfs://latest",
    });
    expect(harness.nodesData[id]?.owner).toBeUndefined();
    expect(harness.nodesData[id]?.nftPublicStory).toBeUndefined();
  });

  it("clearAllCaches drops trusted-source list and visibility caches", () => {
    const personHash = `0x${"cd".repeat(32)}`;
    const harness = createTreeCacheActionsHarness();
    harness.queryCache.set(trustedEndorsersKey(personHash, 1), ["0xsource"]);
    harness.queryCache.set(trustedEndorsementVisibilityKey(personHash, 1, ["0xsource"]), true);

    act(() => {
      harness.hook.result.current.clearAllCaches();
    });

    expect(harness.queryCache.get(trustedEndorsersKey(personHash, 1), 0)).toBeUndefined();
    expect(
      harness.queryCache.get(trustedEndorsementVisibilityKey(personHash, 1, ["0xsource"]), 0),
    ).toBeUndefined();
  });

  it("invalidateByTx clears trusted visibility cache for an endorsed version", () => {
    const personHash = `0x${"ef".repeat(32)}`;
    const sources = ["0xsource"];
    const harness = createTreeCacheActionsHarness();
    harness.queryCache.set(trustedEndorsementVisibilityKey(personHash, 3, sources), false);
    // A different version's visibility must survive a same-person endorsement.
    harness.queryCache.set(trustedEndorsementVisibilityKey(personHash, 4, sources), true);

    act(() => {
      harness.hook.result.current.invalidateByTx({ hints: { personHash, versionIndex: 3 } });
    });

    expect(
      harness.queryCache.get(trustedEndorsementVisibilityKey(personHash, 3, sources), 0),
    ).toBeUndefined();
    expect(harness.queryCache.get(trustedEndorsementVisibilityKey(personHash, 4, sources), 0)).toBe(
      true,
    );
  });
});
