// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Interface, ZeroHash, id } from "ethers";
import Reader from "../../../abi/DeepFamilyReader.json";
import { createTreeSnapshotReader } from "../api/treeReadGateway";
import { QueryCache } from "../../../shared/cache/QueryCache";
import type { NodeData } from "../../../shared/model";
import { buildTreeStorageNamespace } from "./treeStorageScope";
import { useTreeGraphState } from "./useTreeGraphState";

const persistenceMocks = vi.hoisted(() => ({
  blobs: new Map<string, unknown>(),
  readBlob: vi.fn(),
  writeBlob: vi.fn(),
  deleteBlob: vi.fn(),
}));

vi.mock("../../../shared/config/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/config/env")>();
  return { ...actual, isIndexedDbCacheEnabled: () => true };
});

vi.mock("../../../shared/cache/persistence", () => ({
  isIndexedDBSupported: () => true,
  readBlob: (...args: unknown[]) => persistenceMocks.readBlob(...args),
  writeBlob: (...args: unknown[]) => persistenceMocks.writeBlob(...args),
  deleteBlob: (...args: unknown[]) => persistenceMocks.deleteBlob(...args),
}));

const proxyA = "0x00000000000000000000000000000000000000aa";
const proxyB = "0x00000000000000000000000000000000000000bb";
const personHash = `0x${"12".repeat(32)}`;
const nodeId = `${personHash}-v-1`;

const snapshotNode: NodeData = {
  id: nodeId,
  personHash,
  fatherHash: "scope-relationship-father",
  versionIndex: 1,
  fullName: "Scope Alice",
  tokenId: "0",
};

describe("tree plaintext IndexedDB scope", () => {
  beforeEach(() => {
    persistenceMocks.blobs.clear();
    persistenceMocks.readBlob.mockReset();
    persistenceMocks.writeBlob.mockReset();
    persistenceMocks.deleteBlob.mockReset();
    persistenceMocks.readBlob.mockImplementation(async (key: string) => {
      return persistenceMocks.blobs.get(key) ?? null;
    });
    persistenceMocks.writeBlob.mockResolvedValue(undefined);
    persistenceMocks.deleteBlob.mockImplementation(async (key: string) => {
      persistenceMocks.blobs.delete(key);
    });
  });

  afterEach(() => {
    cleanup();
  });

  function mountTree(reader: any, cache = new QueryCache()) {
    const options = {
      rootId: nodeId,
      rootHash: personHash,
      rootVersionIndex: 1,
      provider: reader.runner,
      contract: reader,
      api: { withTreeSnapshot: createTreeSnapshotReader(reader, cache) },
      queryCacheRef: { current: cache },
      storageNS: "refresh-test",
      edgesUnionKey: "union",
      edgesStrictKey: "strict",
      traversal: "dfs" as const,
      childrenMode: "strict" as const,
      strictIncludeUnversionedChildren: false,
      trustedSourceFilterEnabled: false,
      childrenPageLimit: 100,
      t: (key: string) => key,
      push: vi.fn(),
    };
    return renderHook((refreshTick: number) => useTreeGraphState({ ...options, refreshTick }), {
      initialProps: 1,
    });
  }

  it.each([
    ["Failed to fetch", "networkError"],
    ["429 rate limited", "rateLimited"],
    ["Block unavailable", "readFailed"],
  ])("reports a snapshot failure before root preflight: %s", async (message, status) => {
    const { result } = mountTree({
      runner: { send: vi.fn().mockRejectedValue(new Error(message)) },
    });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.loading).toBe(false);
    expect(result.current.rootExists).toBe(false);
    expect(result.current.contractMessage).toBe("familyTree.status." + status);
  });

  it.each([1, 2])(
    "restarts at most once when a receipt invalidates a pending tree (%i clears)",
    async (clears) => {
      const cache = new QueryCache();
      const abi = new Interface(Reader.abi);
      let attempts = 0;
      const runner = {
        getNetwork: async () => ({ chainId: 1n }),
        send: async (method: string, params: any[]) => {
          if (method === "eth_chainId") return "0x1";
          if (method === "eth_getBlockByNumber") {
            if (params[0] === "latest") attempts++;
            return { number: "0x" + attempts, hash: id(String(attempts)) };
          }
          const { name } = abi.parseTransaction(params[0])!;
          const encode = (values: unknown[]) => abi.encodeFunctionResult(name, values);
          const row = [personHash, ZeroHash, ZeroHash, 1, 0, 0, attempts, proxyA, 123];
          if (name === "getVersionDetails") return encode([row, 0, 0, 0]);
          if (name === "listChildren") return encode([[], 0, false, 0]);
          if (name === "listPersonVersions") return encode([[], 1, false, 0]);
          if (name === "getVersionDetailsBatch") {
            // A pin receipt clears the shared epoch while this account's graph is loading.
            if (attempts <= clears) cache.clear("batch:");
            return encode([[[true, attempts, 0, 0, 0]], [row]]);
          }
          throw new Error(name);
        },
      };
      const { result } = mountTree({ runner, interface: abi, target: proxyB }, cache);
      await waitFor(() => expect(result.current.settled).toBe(true));
      expect(attempts).toBe(2);
      if (clears === 1) {
        expect(result.current.graphAnchor?.block?.number).toBe("0x2");
        expect(result.current.contractMessage).toBe("");
        expect(result.current.rootExists).toBe(true);
      } else {
        expect(result.current.graphAnchor).toBeUndefined();
        expect(result.current.contractMessage).toBe("familyTree.status.readFailed");
      }
    },
  );

  it("retains the validated graph on a failed version batch and updates on retry", async () => {
    const version = {
      personHash,
      versionIndex: 1n,
      endorsementCount: 3n,
      fatherHash: ZeroHash,
      motherHash: ZeroHash,
    };
    const details = { version, latestTokenId: 23n, pinnedTokenId: 0n, tokenCount: 1n };
    const reader = {
      getVersionDetails: async () => details,
      getVersionDetailsBatch: vi.fn(async () => ({
        summaries: [{ exists: true, ...details }],
        records: [version],
      })),
      getNFTProfiles: async () => [{ disclosureMask: 1n, identity: { fullName: "Ada" } }],
      listChildren: async () => ({ items: [], totalCount: 0n, hasMore: false, nextOffset: 0n }),
      listPersonVersions: async () => [[], 1n, false, 0n],
    };
    const { result, rerender } = mountTree(reader);
    await waitFor(() => expect(result.current.nodesData[nodeId]?.tokenId).toBe("23"));
    const committed = result.current;
    reader.getVersionDetailsBatch.mockRejectedValueOnce(new Error("429 rate limited"));
    rerender(2);
    await waitFor(() =>
      expect(result.current.contractMessage).toBe("familyTree.status.rateLimited"),
    );
    expect(result.current.nodesData).toBe(committed.nodesData);
    expect(result.current.reachableNodeIds).toBe(committed.reachableNodeIds);
    expect(result.current.progress).toEqual(committed.progress);
    details.latestTokenId = 24n;
    rerender(3);
    await waitFor(() => expect(result.current.nodesData[nodeId]?.tokenId).toBe("24"));
    expect(result.current.contractMessage).toBe("");
  });

  it("is not settled until a build has a result, and settles when there is no root to build", async () => {
    const storageNS = "settled-scope";
    const queryCacheRef = { current: new QueryCache() };
    // Stable, as they are in the app: the build effect depends on both, and fresh
    // functions every render re-run it every render.
    const t = (key: string) => key;
    const push = vi.fn();
    const { result, rerender } = renderHook(
      ({ refreshTick }: { refreshTick: number }) =>
        useTreeGraphState({
          rootId: null,
          rootHash: null,
          rootVersionIndex: null,
          provider: null,
          contract: null,
          api: null,
          queryCacheRef,
          storageNS,
          edgesUnionKey: `${storageNS}::edges.union.v1`,
          edgesStrictKey: `${storageNS}::edges.strict.v1`,
          refreshTick,
          traversal: "dfs",
          childrenMode: "strict",
          strictIncludeUnversionedChildren: false,
          trustedSourceFilterEnabled: false,
          childrenPageLimit: 200,
          t,
          push,
        }),
      { initialProps: { refreshTick: 0 } },
    );

    // Nothing has been asked of the tree yet: not loading, and no result either.
    await waitFor(() => expect(result.current.idbHydrated).toBe(true));
    expect(result.current.loading).toBe(false);
    expect(result.current.settled).toBe(false);

    // With no root configured there is definitely nothing to build — that is a result.
    rerender({ refreshTick: 1 });
    await waitFor(() => expect(result.current.settled).toBe(true));
  });

  it("hydrates only an exact protocol-generation + chain + proxy namespace", async () => {
    const sourceScope = buildTreeStorageNamespace({
      protocolGeneration: "df-relationship-versions-v1",
      chainId: 71,
      contractAddress: proxyA,
    });
    const isolatedScopes = [
      buildTreeStorageNamespace({
        protocolGeneration: "df-relationship-versions-v1",
        chainId: 71,
        contractAddress: proxyB,
      }),
      buildTreeStorageNamespace({
        protocolGeneration: "df-relationship-versions-v1",
        chainId: 1,
        contractAddress: proxyA,
      }),
      buildTreeStorageNamespace({
        protocolGeneration: "df-onchain-biography-v2",
        chainId: 71,
        contractAddress: proxyA,
      }),
    ];
    expect(new Set([sourceScope, ...isolatedScopes])).toHaveProperty("size", 4);
    persistenceMocks.blobs.set(`${sourceScope}::nodesData`, { [nodeId]: snapshotNode });

    const queryCacheRef = { current: new QueryCache() };
    const { result, rerender } = renderHook(
      ({ storageNS }: { storageNS: string }) =>
        useTreeGraphState({
          rootId: null,
          rootHash: null,
          rootVersionIndex: null,
          provider: null,
          contract: null,
          api: null,
          queryCacheRef,
          storageNS,
          edgesUnionKey: `${storageNS}::edges.union.v1`,
          edgesStrictKey: `${storageNS}::edges.strict.v1`,
          refreshTick: 0,
          traversal: "dfs",
          childrenMode: "strict",
          strictIncludeUnversionedChildren: false,
          trustedSourceFilterEnabled: false,
          childrenPageLimit: 200,
          t: (key: string) => key,
          push: vi.fn(),
        }),
      { initialProps: { storageNS: sourceScope } },
    );

    await waitFor(() => expect(result.current.idbHydrated).toBe(true));
    await waitFor(() =>
      expect(result.current.nodesData[nodeId]?.fatherHash).toBe("scope-relationship-father"),
    );

    for (const isolatedScope of isolatedScopes) {
      persistenceMocks.readBlob.mockClear();
      rerender({ storageNS: isolatedScope });
      await waitFor(() =>
        expect(persistenceMocks.readBlob).toHaveBeenCalledWith(`${isolatedScope}::nodesData`),
      );
      await waitFor(() => expect(result.current.nodesData[nodeId]).toBeUndefined());
      expect(persistenceMocks.readBlob).not.toHaveBeenCalledWith(`${sourceScope}::nodesData`);
    }

    persistenceMocks.readBlob.mockClear();
    rerender({ storageNS: sourceScope });
    await waitFor(() =>
      expect(persistenceMocks.readBlob).toHaveBeenCalledWith(`${sourceScope}::nodesData`),
    );
    await waitFor(() =>
      expect(result.current.nodesData[nodeId]?.fatherHash).toBe("scope-relationship-father"),
    );
  });

  it("drops a deferred public snapshot if the scope changes during hydration", async () => {
    const sourceScope = "deferred-snapshot-scope-a";
    const targetScope = "deferred-snapshot-scope-b";
    const freshUnlockedNode: NodeData = {
      ...snapshotNode,
      endorsementCount: 1,
      tokenId: "0",
      versionDetailsFetchedAt: Date.now(),
    };
    let deferSourceRead = true;
    let resolveSourceRead!: (value: unknown) => void;
    persistenceMocks.readBlob.mockImplementation((key: string) => {
      if (deferSourceRead && key === `${sourceScope}::nodesData`) {
        deferSourceRead = false;
        return new Promise((resolve) => {
          resolveSourceRead = resolve;
        });
      }
      return Promise.resolve(persistenceMocks.blobs.get(key) ?? null);
    });
    const queryCacheRef = { current: new QueryCache() };
    const api = { getVersionDetails: vi.fn(), getNFTDetails: vi.fn(), getStoryMetadata: vi.fn() };
    const contract = {};
    const { result, rerender } = renderHook(
      ({ storageNS, enabled }: { storageNS: string; enabled: boolean }) =>
        useTreeGraphState({
          rootId: null,
          rootHash: null,
          rootVersionIndex: null,
          provider: null,
          contract: enabled ? contract : null,
          api: enabled ? api : null,
          queryCacheRef,
          storageNS,
          edgesUnionKey: `${storageNS}::edges.union.v1`,
          edgesStrictKey: `${storageNS}::edges.strict.v1`,
          refreshTick: 0,
          traversal: "dfs",
          childrenMode: "strict",
          strictIncludeUnversionedChildren: false,
          trustedSourceFilterEnabled: false,
          childrenPageLimit: 200,
          t: (key: string) => key,
          push: vi.fn(),
        }),
      { initialProps: { storageNS: sourceScope, enabled: true } },
    );
    await waitFor(() => expect(resolveSourceRead).toBeTypeOf("function"));

    rerender({ storageNS: targetScope, enabled: false });
    await waitFor(() => expect(result.current.nodesData[nodeId]).toBeUndefined());
    await act(async () => {
      resolveSourceRead({ [nodeId]: freshUnlockedNode });
      await Promise.resolve();
    });

    expect(result.current.nodesData[nodeId]).toBeUndefined();
    expect(JSON.stringify(result.current.nodesData)).not.toContain("scope-relationship-father");
    expect(JSON.stringify(result.current.nodesData)).not.toContain("scope-public-biography");
  });

  it("drops deferred enrichment patches carrying old-scope details after a scope switch", async () => {
    const sourceScope = "deferred-fetch-scope-a";
    const targetScope = "deferred-fetch-scope-b";
    let resolveNft!: (value: unknown) => void;
    const snapshot = {
      getVersionDetails: vi.fn(async () => ({})),
      getTotalVersions: vi.fn(async () => 1),
      listChildrenStrictAll: vi.fn(async () => []),
      readNodes: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveNft = resolve;
          }),
      ),
    };
    const api = {
      withTreeSnapshot: vi.fn((read: (s: typeof snapshot) => Promise<unknown>) => read(snapshot)),
    };
    const t = (key: string) => key;
    const push = vi.fn();
    const contract = {};
    const queryCacheRef = { current: new QueryCache() };
    const { result, rerender } = renderHook(
      ({ storageNS, enabled }: { storageNS: string; enabled: boolean }) =>
        useTreeGraphState({
          rootId: nodeId,
          rootHash: personHash,
          rootVersionIndex: 1,
          provider: null,
          contract: enabled ? contract : null,
          api: enabled ? api : null,
          queryCacheRef,
          storageNS,
          edgesUnionKey: `${storageNS}::edges.union.v1`,
          edgesStrictKey: `${storageNS}::edges.strict.v1`,
          refreshTick: 1,
          traversal: "dfs",
          childrenMode: "strict",
          strictIncludeUnversionedChildren: false,
          trustedSourceFilterEnabled: false,
          childrenPageLimit: 200,
          t,
          push,
        }),
      { initialProps: { storageNS: sourceScope, enabled: true } },
    );
    await waitFor(() => expect(result.current.idbHydrated).toBe(true));

    await waitFor(() => expect(snapshot.readNodes).toHaveBeenCalledOnce());
    expect(result.current.reachableNodeIds).toEqual([]);
    expect(result.current.endorsementsReady).toBe(false);
    rerender({ storageNS: targetScope, enabled: false });
    await waitFor(() => expect(result.current.nodesData[nodeId]).toBeUndefined());
    await act(async () => {
      resolveNft([
        {
          version: {
            version: {},
            endorsementCount: 2,
            latestTokenId: "42",
            pinnedTokenId: "0",
            displayTokenId: "42",
          },
          core: { fullName: "Public NFT Name" },
        },
      ]);
      await Promise.resolve();
    });

    expect(result.current.nodesData[nodeId]).toBeUndefined();
    expect(JSON.stringify(result.current.nodesData)).not.toContain("scope-relationship-father");
    expect(JSON.stringify(result.current.nodesData)).not.toContain("scope-public-biography");
  });
});
