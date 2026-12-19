// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
