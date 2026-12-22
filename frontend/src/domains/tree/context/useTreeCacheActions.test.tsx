// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDeepFamilyInterface } from "../../../shared/clients/contractFactory";
import { QueryCache } from "../../../shared/cache/QueryCache";
import {
  nftKey,
  vdKey,
  trustedEndorsementVisibilityKey,
  trustedEndorsersKey,
} from "../../../shared/cache/queryKeys";
import { makeNodeId, type NodeData, type NodeId } from "../../../shared/model";
import type { EdgeStoreStrict, EdgeStoreUnion } from "../model/treeStore";
import {
  readSavedTree,
  savedTreeRevision,
  writeSavedTree,
  type SavedTree,
} from "../services/savedTree";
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

  const api = options.api && {
    readNodes: (targets: unknown[], needs: (target: unknown, id: string) => boolean) =>
      Promise.all(targets.map(async (target) => {
        const version = await options.api.getVersionDetails();
        const id = version.displayTokenId;
        const nft = id !== "0" && needs(target, id) ? await options.api.getNFTDetails(id) : undefined;
        return { version, core: nft?.core };
      })),
  };
  const family = createDeepFamilyInterface();
  const hook = renderHook(({ cache, storageNS }) =>
    useTreeCacheActions({
      api: api ?? null,
      contractAddress: null,
      eventInterfaceRef: { current: family },
      queryCacheRef: { current: cache },
      nodesDataRef,
      setNodesData,
      setEdgesUnion,
      setEdgesStrict,
      setReachableNodeIds,
      setProgress: vi.fn(),
      refresh,
      storageNS,
      useIndexedDbCache: options.useIndexedDbCache ?? false,
    }),
    { initialProps: { cache: queryCache, storageNS: options.storageNS ?? "test-tree" } },
  );

  return {
    family,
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
      getVersionDetails: vi.fn(async () => ({ version: {}, latestTokenId: "78", pinnedTokenId: "0", displayTokenId: "78", endorsementCount: 2 })),
      getNFTDetails: vi.fn(async () => ({ core: { fullName: "New" }, version: {} })),
      getStoryMetadata: vi.fn(async () => ({ totalRecords: 0 })),
    } });

    await act(async () => {
      await harness.hook.result.current.refreshVersionTokens({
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
    });
    expect(harness.nodesData[id]?.owner).toBeUndefined();
    expect(harness.nodesData[id]?.nftPublicStory).toBeUndefined();
  });

  it("requests a refresh if the version read after a confirmed pin fails", async () => {
    const personHash = `0x${"ab".repeat(32)}`;
    const id = makeNodeId(personHash, 2);
    const person = { id, personHash, versionIndex: 2, tokenId: "76" };
    const harness = createTreeCacheActionsHarness(
      { [id]: person },
      {
        api: { getVersionDetails: vi.fn().mockRejectedValue(new Error("429 rate limited")) },
      },
    );
    await act(() =>
      harness.hook.result.current.refreshVersionTokens({
        personHash,
        versionIndex: 2,
        account: "0xviewer",
        pinnedTokenId: "72",
      }),
    );
    expect(harness.refresh).toHaveBeenCalledOnce();
    expect(harness.nodesData[id].tokenId).toBe("76");
  });

  it("switches biographies on pin and clear and keeps a pin when a newer mint arrives", async () => {
    const personHash = `0x${"ab".repeat(32)}`;
    const id = makeNodeId(personHash, 2);
    const getVersionDetails = vi.fn()
      .mockResolvedValueOnce({ version: {}, latestTokenId: "78", pinnedTokenId: "72", displayTokenId: "72" })
      .mockResolvedValueOnce({ version: {}, latestTokenId: "79", pinnedTokenId: "72", displayTokenId: "72" })
      .mockResolvedValueOnce({ version: {}, latestTokenId: "79", pinnedTokenId: "0", displayTokenId: "79" });
    const getNFTDetails = vi.fn(async (tokenId) => ({
      core: { fullName: "NFT " + tokenId, disclosureMask: 1, hasAvatar: tokenId === "72" },
      version: {},
    }));
    const harness = createTreeCacheActionsHarness({
      [id]: { id, personHash, versionIndex: 2, tokenId: "78", owner: "0xold", fullName: "Existing" },
    }, { api: { getVersionDetails, getNFTDetails, getStoryMetadata: async () => ({ totalRecords: 0 }) } });
    const target = { personHash, versionIndex: 2 };
    const account = "0xviewer";
    await act(() => harness.hook.result.current.refreshVersionTokens({ ...target, account, pinnedTokenId: "72" }));
    expect(harness.nodesData[id]).toMatchObject({ fullName: "NFT 72", tokenId: "72", latestTokenId: "78", hasAvatar: true });
    expect(harness.nodesData[id].owner).toBeUndefined();
    await act(() => harness.hook.result.current.refreshVersionTokens({ ...target, tokenId: "79" }));
    expect(harness.nodesData[id]).toMatchObject({ tokenId: "72", pinnedTokenId: "72", latestTokenId: "79" });
    expect(harness.refresh).not.toHaveBeenCalled();
    await act(() => harness.hook.result.current.refreshVersionTokens({ ...target, account, pinnedTokenId: "0" }));
    expect(harness.nodesData[id]).toMatchObject({ fullName: "NFT 79", tokenId: "79", pinnedTokenId: "0", hasAvatar: false });
    expect(getNFTDetails.mock.calls.map(([id]) => id)).toEqual(["72", "79"]);
  });

  it.each(["0", "77"])("ignores delayed mint reads of token %s after a network round trip", async (tokenId) => {
    const personHash = `0x${"ab".repeat(32)}`;
    let resolve!: (value: unknown) => void;
    const api = {
      getVersionDetails: vi.fn(() => new Promise((done) => { resolve = done; })),
      getNFTDetails: vi.fn(async () => ({ core: { fullName: "Old network" }, version: {} })),
      getStoryMetadata: vi.fn(async () => ({ totalRecords: 0 })),
    };
    const harness = createTreeCacheActionsHarness({}, { api });
    const { hook, queryCache, refresh } = harness;
    const staleMint = hook.result.current.refreshVersionTokens;
    const args = { personHash, versionIndex: 2, tokenId: "77" };
    act(() => { void staleMint(args); });
    hook.rerender({ cache: new QueryCache(), storageNS: "other-tree" });
    hook.rerender({ cache: queryCache, storageNS: "test-tree" });
    await act(async () => {
      resolve({ version: {}, latestTokenId: tokenId, pinnedTokenId: "0", displayTokenId: tokenId, endorsementCount: 2 });
    });
    act(() => { void staleMint(args); });
    expect(api.getVersionDetails).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(harness.nodesData).toEqual({});
  });

  it("rebuilds the graph at one block when a version changes relationships", () => {
    const { hook, refresh } = createTreeCacheActionsHarness();
    act(() => hook.result.current.invalidateByTx({ events: { PersonVersionAdded: {
      personHash: "0xabc", versionIndex: 2, fatherHash: "0xdef", fatherVersionIndex: 1,
    } } }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("decodes a family endorsement receipt, drops both versions and rechecks visibility", () => {
    const personHash = `0x${"ab".repeat(32)}`;
    const user = `0x${"11".repeat(20)}`;
    const id = makeNodeId(personHash, 1);
    const harness = createTreeCacheActionsHarness({
      [id]: { id, personHash, versionIndex: 1, versionDetailsFetchedAt: Date.now() },
    });
    const { queryCache, family, hook } = harness;
    const keys = [
      vdKey(personHash, 1), vdKey(personHash, 2), nftKey("77"),
      trustedEndorsementVisibilityKey(personHash, 1, [user]),
      trustedEndorsementVisibilityKey(personHash, 2, [user]),
    ];
    for (const key of keys) queryCache.set(key, true);
    queryCache.set(nftKey("78"), true);
    const log = family.encodeEventLog(family.getEvent("PersonVersionEndorsed")!, [
      personHash, user, 2, 77, user, 0, user, 0, 0, 1,
    ]);
    act(() => hook.result.current.invalidateByTx({ receipt: { logs: [log] } }));
    for (const key of keys) expect(queryCache.getEntry(key)).toBeUndefined();
    expect(queryCache.get(nftKey("78"), 0)).toBe(true);
    expect(harness.nodesData[id].versionDetailsFetchedAt).toBe(0);
    expect(harness.refresh).toHaveBeenCalledOnce();
  });

  it("rechecks the visible tree after a cancellation and preserves other versions", () => {
    const personHash = `0x${"ab".repeat(32)}`;
    const user = `0x${"11".repeat(20)}`;
    const { family, hook, queryCache, refresh } = createTreeCacheActionsHarness();
    const key = trustedEndorsementVisibilityKey(personHash, 2, [user]);
    queryCache.set(key, true);
    queryCache.set(vdKey(personHash, 1), true);
    const log = family.encodeEventLog(family.getEvent("EndorsementCancelled")!, [
      personHash, user, 2, 1,
    ]);
    act(() => hook.result.current.invalidateByTx({ receipt: { logs: [log] } }));
    expect(queryCache.getEntry(key)).toBeUndefined();
    expect(queryCache.get(vdKey(personHash, 1), 0)).toBe(true);
    expect(refresh).toHaveBeenCalledOnce();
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

  it("clearAllCaches deletes the tree saved for this scope, even if a write is waiting", async () => {
    const tree = { key: "root", reachableNodeIds: ["0xabc-v-1"] } as unknown as SavedTree;
    for (const scope of ["test-tree", "other-tree"]) await writeSavedTree(scope, tree);
    const waiting = savedTreeRevision("test-tree");
    const { hook } = createTreeCacheActionsHarness({}, { useIndexedDbCache: true });
    act(() => hook.result.current.clearAllCaches());
    await writeSavedTree("test-tree", tree, waiting);
    expect(await readSavedTree("test-tree")).toBeNull();
    expect(await readSavedTree("other-tree")).toEqual(tree);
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
