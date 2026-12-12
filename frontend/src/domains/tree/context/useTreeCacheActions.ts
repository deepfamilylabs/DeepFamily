import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { Interface } from "ethers";
import type React from "react";
import { deleteBlob, isIndexedDBSupported } from "../../../shared/cache/persistence";
import type { QueryCache } from "../../../shared/cache/QueryCache";
import {
  csKey,
  cuKey,
  nftKey,
  normalizeHashKey,
  parseVdKey,
  storyKey,
  trustedEndorsementVisibilityPrefix,
  tvKey,
  vdKey,
} from "../../../shared/cache/queryKeys";
import {
  applyNodeDetailNftDetails,
  applyNodeDetailVersionDetails,
  applyNodeEnrichmentPatches,
  bumpNodeEndorsementCount,
  fetchNodeEnrichmentBatch,
  type NodeData,
  type NodeId,
  type NodeKeyMinimal,
  type VersionTokenChange,
  type ParsedNftDetails,
  type ParsedVersionDetails,
  type StoryDataResult,
} from "../../../shared/model";
import type { EdgeStoreStrict, EdgeStoreUnion } from "../model/treeStore";
import {
  addPlaceholderNodes,
  mergeReachableNodeIds,
  removeStrictEdges,
  removeUnionEdges,
  zeroVersionDetailFetchTimes,
} from "../services/treeEdgeState";
import { reloadInvalidatedTreeEdges } from "../services/treeEdgeRefresh";
import {
  buildTreeTxInvalidation,
  getInvalidateKeysAfterPersonVersionAdded,
  type TreeTxInvalidationInput,
} from "../services/treeInvalidation";
import { applyTotalVersionsToNodes } from "../selectors/treeTotals";
import {
  deleteTreeNodesSnapshot,
  invalidateAllTreeNodesWrites,
} from "../services/treeNodesPersistence";
import type { TreeProgress } from "./types";

interface UseTreeCacheActionsOptions {
  api: any;
  contractAddress?: string | null;
  eventInterfaceRef: React.MutableRefObject<Interface>;
  queryCacheRef: { current: QueryCache };
  nodesDataRef: React.MutableRefObject<Record<string, NodeData>>;
  edgesStrictRef: React.MutableRefObject<EdgeStoreStrict>;
  reachableNodeIdsRef: React.MutableRefObject<NodeId[]>;
  setNodesData: React.Dispatch<React.SetStateAction<Record<string, NodeData>>>;
  setEdgesUnion: React.Dispatch<React.SetStateAction<EdgeStoreUnion>>;
  setEdgesStrict: React.Dispatch<React.SetStateAction<EdgeStoreStrict>>;
  setReachableNodeIds: React.Dispatch<React.SetStateAction<NodeId[]>>;
  setProgress: React.Dispatch<React.SetStateAction<TreeProgress | undefined>>;
  refresh: () => void;
  storageNS: string;
  edgesUnionKey: string;
  edgesStrictKey: string;
  useIndexedDbCache: boolean;
  childrenPageLimit: number;
  totalVersionsTtlMs: number;
}

export function useTreeCacheActions(options: UseTreeCacheActionsOptions) {
  const { setNodesData, setEdgesUnion, setEdgesStrict, setReachableNodeIds, setProgress, refresh } = options;
  const nodesStorageKey = `${options.storageNS}::nodesData`;
  // Each visit gets a distinct identity, including a switch back to a previous network.
  const queryCache = options.queryCacheRef.current;
  const scope = useMemo(
    () => ({ api: options.api, storageNS: options.storageNS, queryCache }),
    [options.api, options.storageNS, queryCache],
  );
  const activeScope = useRef<typeof scope | null>(scope);
  useLayoutEffect(() => {
    activeScope.current = scope;
    return () => {
      activeScope.current = null;
    };
  }, [scope]);

  const clearTreeQueryCaches = useCallback(
    (includeNodeDetailKeys: boolean) => {
      options.queryCacheRef.current.clear("tv:");
      options.queryCacheRef.current.clear("cs:");
      options.queryCacheRef.current.clear("cu:");
      // Trusted-source list (`te:`) and per-version visibility (`tev:`) caches gate
      // which nodes the tree filter shows. They are tied to the current trusted-source
      // set, so a full tree-cache clear must drop them too (e.g. after editing sources).
      options.queryCacheRef.current.clear("te:");
      options.queryCacheRef.current.clear("tev:");

      if (!includeNodeDetailKeys) return;
      const seenVersionKeys = new Set<string>();
      const seenTokenIds = new Set<string>();
      for (const node of Object.values(options.nodesDataRef.current)) {
        if (
          node?.personHash &&
          Number.isFinite(Number(node.versionIndex)) &&
          Number(node.versionIndex) > 0
        ) {
          seenVersionKeys.add(vdKey(node.personHash, Number(node.versionIndex)));
          seenVersionKeys.add(tvKey(node.personHash));
          seenVersionKeys.add(csKey(node.personHash, Number(node.versionIndex)));
          seenVersionKeys.add(cuKey(node.personHash));
        }
        if (node?.tokenId && String(node.tokenId) !== "0") {
          seenTokenIds.add(String(node.tokenId));
        }
      }

      for (const key of seenVersionKeys) {
        options.queryCacheRef.current.clear(key);
      }
      for (const tokenId of seenTokenIds) {
        options.queryCacheRef.current.clear(nftKey(tokenId));
        options.queryCacheRef.current.clear(storyKey(tokenId));
        options.queryCacheRef.current.clear(`${storyKey(tokenId)}:meta`);
      }
    },
    [options.nodesDataRef, options.queryCacheRef],
  );

  const clearAllCaches = useCallback(() => {
    setNodesData({});
    setEdgesUnion({});
    setEdgesStrict({});
    // Query invalidation needs the old node snapshot to discover its detail keys.
    clearTreeQueryCaches(true);
    options.nodesDataRef.current = {};
    setReachableNodeIds([]);
    setProgress(undefined);
    // No rebuild is queued by clearing alone, so the tree stays settled: an empty
    // store is the honest result until the next refresh, not a load in progress.
    if (options.useIndexedDbCache && isIndexedDBSupported()) {
      deleteTreeNodesSnapshot(nodesStorageKey).catch(() => {});
      deleteBlob(options.edgesUnionKey).catch(() => {});
      deleteBlob(options.edgesStrictKey).catch(() => {});
    } else {
      invalidateAllTreeNodesWrites(nodesStorageKey);
    }
  }, [
    clearTreeQueryCaches,
    options.edgesStrictKey,
    options.edgesUnionKey,
    setEdgesStrict,
    setEdgesUnion,
    setNodesData,
    options.nodesDataRef,
    setProgress,
    setReachableNodeIds,
    nodesStorageKey,
    options.useIndexedDbCache,
  ]);

  const invalidateTreeRootCache = useCallback(() => {
    setReachableNodeIds([]);
    setProgress(undefined);
    setEdgesUnion({});
    setEdgesStrict({});
    clearTreeQueryCaches(false);
    if (options.useIndexedDbCache && isIndexedDBSupported()) {
      deleteBlob(options.edgesUnionKey).catch(() => {});
      deleteBlob(options.edgesStrictKey).catch(() => {});
    }
    refresh();
  }, [
    clearTreeQueryCaches,
    options.edgesStrictKey,
    options.edgesUnionKey,
    refresh,
    setEdgesStrict,
    setEdgesUnion,
    setProgress,
    setReachableNodeIds,
    options.useIndexedDbCache,
  ]);

  const updateTotalVersions = useCallback(
    (personHash: string, totalVersions: number) => {
      setNodesData((prev) => applyTotalVersionsToNodes(prev, personHash, totalVersions));
    },
    [setNodesData],
  );

  const refreshInvalidatedEdges = useCallback(
    async (invalidation: ReturnType<typeof getInvalidateKeysAfterPersonVersionAdded>) => {
      if (!options.api) {
        refresh();
        return;
      }
      const { unionUpserts, strictUpserts, newReachableChildren } =
        await reloadInvalidatedTreeEdges({
          api: options.api,
          invalidation,
          reachableNodeIds: options.reachableNodeIdsRef.current,
          edgesStrict: options.edgesStrictRef.current,
          childrenPageLimit: options.childrenPageLimit,
          totalVersionsTtlMs: options.totalVersionsTtlMs,
          onTotalVersions: updateTotalVersions,
        });

      if (Object.keys(unionUpserts).length) {
        setEdgesUnion((prev) => ({ ...prev, ...unionUpserts }));
      }
      if (Object.keys(strictUpserts).length) {
        setEdgesStrict((prev) => ({ ...prev, ...strictUpserts }));
      }

      if (newReachableChildren.length) {
        setNodesData((prev) => addPlaceholderNodes(prev, newReachableChildren));
        setReachableNodeIds((prev) => mergeReachableNodeIds(prev, newReachableChildren));
      }
    },
    [
      options.api,
      options.childrenPageLimit,
      options.edgesStrictRef,
      options.reachableNodeIdsRef,
      refresh,
      setEdgesStrict,
      setEdgesUnion,
      setNodesData,
      setReachableNodeIds,
      options.totalVersionsTtlMs,
      updateTotalVersions,
    ],
  );

  const invalidateByTx = useCallback(
    (input?: TreeTxInvalidationInput | null) => {
      if (!input) return;

      const invalidation = buildTreeTxInvalidation(input, {
        eventInterface: options.eventInterfaceRef.current,
        contractAddress: options.contractAddress,
      });
      const versionDetailKeys = new Set(invalidation.versionDetailKeys);
      const endorsedPeople = new Set(
        invalidation.parsedEvents.PersonVersionEndorsed.map(({ personHash }) => normalizeHashKey(personHash)),
      );

      // The receipt identifies the destination version. A switch also changes the previous one.
      for (const personHash of endorsedPeople) {
        options.queryCacheRef.current.clear(`vd:${personHash}:`);
        options.queryCacheRef.current.clear(`tev:${personHash}:`);
      }
      if (endorsedPeople.size) {
        for (const { personHash, versionIndex } of Object.values(options.nodesDataRef.current)) {
          if (endorsedPeople.has(normalizeHashKey(personHash))) {
            versionDetailKeys.add(vdKey(personHash, versionIndex));
          }
        }
      }

      for (const key of invalidation.totalVersionsKeys) {
        options.queryCacheRef.current.clear(key);
      }
      for (const key of versionDetailKeys) {
        options.queryCacheRef.current.clear(key);
        // An endorsement/withdrawal flips this version's trusted visibility, so drop the
        // cached `tev:` results for every trusted-source set keyed on this person+version.
        const parsed = parseVdKey(key);
        if (parsed) {
          options.queryCacheRef.current.clear(
            trustedEndorsementVisibilityPrefix(parsed.hashLower, parsed.versionIndex),
          );
        }
      }
      for (const key of invalidation.nftKeys) {
        options.queryCacheRef.current.clear(key);
      }

      if (versionDetailKeys.size > 0) {
        setNodesData((prev) =>
          zeroVersionDetailFetchTimes(prev, Array.from(versionDetailKeys)),
        );
      }

      if (endorsedPeople.size || invalidation.parsedEvents.EndorsementCancelled.length) {
        // Recompute reachability when a trusted source adds, moves or withdraws its vote.
        refresh();
      }

      if (invalidation.unionKeys.length > 0) {
        setEdgesUnion((prev) => removeUnionEdges(prev, invalidation.unionKeys));
      }

      if (invalidation.strictKeys.length > 0 || invalidation.strictPrefixes.length > 0) {
        setEdgesStrict((prev) =>
          removeStrictEdges({
            edgesStrict: prev,
            strictKeys: invalidation.strictKeys,
            strictPrefixes: invalidation.strictPrefixes,
          }),
        );
      }

      if (
        invalidation.unionKeys.length > 0 ||
        invalidation.strictKeys.length > 0 ||
        invalidation.strictPrefixes.length > 0
      ) {
        refreshInvalidatedEdges({
          totalVersionsKeys: invalidation.totalVersionsKeys,
          unionKeys: invalidation.unionKeys,
          strictKeys: invalidation.strictKeys,
          strictPrefixes: invalidation.strictPrefixes,
        }).catch(() => refresh());
      }
    },
    [
      options.contractAddress,
      options.eventInterfaceRef,
      options.nodesDataRef,
      options.queryCacheRef,
      refresh,
      setEdgesStrict,
      setEdgesUnion,
      setNodesData,
      refreshInvalidatedEdges,
    ],
  );

  const bumpEndorsementCount = useCallback(
    (personHash: string, versionIndex: number, delta: number = 1) => {
      if (!personHash || !Number.isFinite(Number(versionIndex))) return;
      setNodesData((prev) =>
        bumpNodeEndorsementCount(prev, personHash, Number(versionIndex), delta),
      );
    },
    [setNodesData],
  );

  const refreshVersionTokens = useCallback(
    async (change: VersionTokenChange) => {
      const isCurrent = () => activeScope.current === scope;
      const { personHash, versionIndex } = change;
      const pin = "pinnedTokenId" in change;
      const key = vdKey(personHash, versionIndex, pin ? change.account : null);
      // A pending transaction can finish after the viewer or page has changed.
      if (pin) scope.queryCache.clear(key);
      if (!isCurrent()) return;
      if (!pin) {
        invalidateByTx({
          receipt: change.receipt,
          hints: { personHash, versionIndex, tokenId: change.tokenId },
        } as TreeTxInvalidationInput);
      }
      if (!scope.api) return;
      const { patches } = await fetchNodeEnrichmentBatch({
        targets: [{ h: personHash, v: versionIndex }],
        api: scope.api,
        versionDetailsTtlMs: 0,
        nftDetailsTtlMs: 0,
        getVersionDetailsFetchedAt: () => Date.now(),
        getCurrentNode: (id) => (isCurrent() ? options.nodesDataRef.current[id] : undefined),
        readStoryMetadata: (id) => scope.api.getStoryMetadata(id),
      });
      if (!isCurrent()) return;
      const version = patches.find((patch) => patch.forTokenId === undefined)?.patch;
      // Only the latest mint is monotonic. A viewer may deliberately choose an older NFT.
      const stale = pin
        ? version?.pinnedTokenId !== change.pinnedTokenId
        : BigInt(version?.latestTokenId ?? 0) < BigInt(change.tokenId);
      if (stale) {
        scope.queryCache.clear(key);
        setNodesData((prev) => zeroVersionDetailFetchTimes(prev, [key]));
        refresh();
        return;
      }
      setNodesData((prev) => (isCurrent() ? applyNodeEnrichmentPatches(prev, patches) : prev));
    },
    [setNodesData, invalidateByTx, scope, options.nodesDataRef, refresh],
  );

  const mergeNodeDetail = useCallback(
    (
      selected: NodeKeyMinimal,
      details: {
        versionDetails?: ParsedVersionDetails | null;
        nftDetails?: { tokenId: string; parsed: ParsedNftDetails } | null;
        storyData?: StoryDataResult | null;
      },
    ) => {
      if (!selected) return;
      const { versionDetails, nftDetails, storyData } = details;
      if (versionDetails) {
        setNodesData((prev) =>
          applyNodeDetailVersionDetails({
            nodesData: prev,
            selected,
            parsed: versionDetails,
            fetchedAt: Date.now(),
          }),
        );
      }
      if (nftDetails) {
        setNodesData((prev) =>
          applyNodeDetailNftDetails({
            nodesData: prev,
            selected,
            tokenId: nftDetails.tokenId,
            nftDetails: nftDetails.parsed,
            storyData: storyData ?? undefined,
          }),
        );
      }
    },
    [setNodesData],
  );

  return {
    clearAllCaches,
    invalidateTreeRootCache,
    invalidateByTx,
    bumpEndorsementCount,
    refreshVersionTokens,
    mergeNodeDetail,
  };
}
