import { useCallback, useEffect, useRef, useState } from "react";
import { readBlob, writeBlob, isIndexedDBSupported } from "../../../shared/cache/persistence";
import { InvalidatedSnapshot } from "../../../shared/clients/readSnapshot";
import type { QueryCache } from "../../../shared/cache/QueryCache";
import { isIndexedDbCacheEnabled } from "../../../shared/config/env";
import { getRuntimeFamilyTreeConfig } from "../config/familyTreeConfig";
import type { NodeData, NodeId } from "../../../shared/model";
import type { EdgeStoreStrict, EdgeStoreUnion } from "../model/treeStore";
import { buildTreeFetchRunKey } from "../services/treeTraversalState";
import { readTreeGraph } from "../services/readTreeGraph";
import { classifyTreeSessionConnectionError } from "../services/treeSessionErrors";
import type { TreeSnapshotApi } from "../api/treeReadGateway";
import {
  captureTreeNodesPersistenceRevision,
  readTreeNodesSnapshot,
  writeTreeNodesSnapshot,
} from "../services/treeNodesPersistence";
import type { TreeDebugStats, TreeProgress } from "./types";

const USE_INDEXEDDB_CACHE = isIndexedDbCacheEnabled();

interface UseTreeGraphStateOptions {
  rootId: NodeId | null;
  rootHash?: string | null;
  rootVersionIndex?: number | string | null;
  provider: any;
  contract: any;
  readerUnavailable?: boolean;
  api: any;
  queryCacheRef: { current: QueryCache };
  storageNS: string;
  viewer?: string | null;
  edgesUnionKey: string;
  edgesStrictKey: string;
  refreshTick: number;
  traversal: "dfs" | "bfs";
  childrenMode: "strict" | "union";
  strictIncludeUnversionedChildren: boolean;
  trustedSourceFilterEnabled: boolean;
  childrenPageLimit: number;
  t: any;
  push: (error: any, meta?: any) => void;
}

export interface TreeGraphStateResult {
  idbHydrated: boolean;
  nodesData: Record<string, NodeData>;
  setNodesData: React.Dispatch<React.SetStateAction<Record<string, NodeData>>>;
  nodesDataRef: React.MutableRefObject<Record<string, NodeData>>;
  edgesUnion: EdgeStoreUnion;
  setEdgesUnion: React.Dispatch<React.SetStateAction<EdgeStoreUnion>>;
  edgesStrict: EdgeStoreStrict;
  setEdgesStrict: React.Dispatch<React.SetStateAction<EdgeStoreStrict>>;
  reachableNodeIds: NodeId[];
  graphAnchor?: TreeSnapshotApi["anchor"];
  setReachableNodeIds: React.Dispatch<React.SetStateAction<NodeId[]>>;
  loading: boolean;
  setLoading: React.Dispatch<React.SetStateAction<boolean>>;
  settled: boolean;
  setSettled: React.Dispatch<React.SetStateAction<boolean>>;
  rootExists: boolean;
  setRootExists: React.Dispatch<React.SetStateAction<boolean>>;
  progress: TreeProgress | undefined;
  setProgress: React.Dispatch<React.SetStateAction<TreeProgress | undefined>>;
  contractMessage: string;
  setContractMessage: React.Dispatch<React.SetStateAction<string>>;
  endorsementsReady: boolean;
  trustedFilterActive: boolean;
  spouseVersionResolution: Map<string, number>;
  debugStatsRef: React.MutableRefObject<TreeDebugStats>;
  getDebugStats: () => TreeDebugStats;
}

export function useTreeGraphState(options: UseTreeGraphStateOptions): TreeGraphStateResult {
  const { push, t } = options;
  const storageScopeRef = useRef({ storageNS: options.storageNS, generation: 0 });
  if (storageScopeRef.current.storageNS !== options.storageNS) {
    storageScopeRef.current = {
      storageNS: options.storageNS,
      generation: storageScopeRef.current.generation + 1,
    };
  }
  // Hydration for the previous wallet must never start a new traversal.
  const [hydratedScope, setHydratedScope] = useState<typeof storageScopeRef.current | null>(null);
  const idbHydrated =
    !USE_INDEXEDDB_CACHE || !isIndexedDBSupported() || hydratedScope === storageScopeRef.current;
  const [nodesData, setNodesData] = useState<Record<string, NodeData>>({});
  const nodesDataRef = useRef(nodesData);
  useEffect(() => {
    nodesDataRef.current = nodesData;
  }, [nodesData]);

  const [edgesUnion, setEdgesUnion] = useState<EdgeStoreUnion>({});

  const [edgesStrict, setEdgesStrict] = useState<EdgeStoreStrict>({});

  const [graphAnchor, setGraphAnchor] = useState<TreeSnapshotApi["anchor"]>();
  const [reachableNodeIds, setReachableNodeIds] = useState<NodeId[]>([]);

  const [loading, setLoading] = useState(false);
  // Whether the tree has a result for its current inputs: a finished build, or a
  // definite reason there is none. `loading` cannot say this on its own — it is
  // false before the first build starts and between a reset and the next build —
  // so a consumer reading `!loading` as final flashes an empty state.
  const [settled, setSettled] = useState(false);
  const [rootExists, setRootExists] = useState(false);
  const [progress, setProgress] = useState<TreeProgress | undefined>(undefined);
  const committedProgress = useRef<TreeProgress>();
  const [contractMessage, setContractMessage] = useState("");
  const endorsementsReady = settled && rootExists && reachableNodeIds.length > 0;
  // True when the root version exposes trusted endorsers, so the build session filters
  // out versions not endorsed by a trusted source. The view layer reads this to restrict
  // projection to the reachable (visible) set instead of the raw, unfiltered edge stores.
  const [trustedFilterActive, setTrustedFilterActive] = useState(false);

  // Map unversioned co-parents to their selected version in this graph.
  const [spouseVersionResolution, setSpouseVersionResolution] = useState<Map<string, number>>(
    () => new Map(),
  );

  const fetchRunKeyRef = useRef<string | null>(null);
  const stageLoggedRef = useRef<Set<string>>(new Set());
  const debugStatsRef = useRef<TreeDebugStats>({
    inflightCount: 0,
    edgeCacheHits: { strict: 0, union: 0 },
    edgeCacheMisses: { strict: 0, union: 0 },
    lastEdgeFetchAt: {},
    totalVersionsCacheHits: 0,
    totalVersionsCacheMisses: 0,
  });

  const getDebugStats = useCallback(
    () => ({
      ...debugStatsRef.current,
      inflightCount: options.queryCacheRef.current.inflightCount(),
    }),
    [options.queryCacheRef],
  );

  useEffect(() => {
    fetchRunKeyRef.current = null;
    setSettled(false);
    setLoading(false);
    setRootExists(false);
    setReachableNodeIds([]);
    setNodesData({});
    setEdgesUnion({});
    setEdgesStrict({});
    setSpouseVersionResolution(new Map());
  }, [options.storageNS]);

  useEffect(() => {
    if (!USE_INDEXEDDB_CACHE || !isIndexedDBSupported()) return;
    let cancelled = false;
    const hydrationScope = storageScopeRef.current;
    const isCurrentHydration = () => !cancelled && storageScopeRef.current === hydrationScope;
    (async () => {
      try {
        const [idbNodes, idbEdgesUnion, idbEdgesStrict] = await Promise.all([
          readTreeNodesSnapshot(`${options.storageNS}::nodesData`).catch(() => null),
          readBlob<EdgeStoreUnion>(options.edgesUnionKey).catch(() => null),
          readBlob<EdgeStoreStrict>(options.edgesStrictKey).catch(() => null),
        ]);
        if (!isCurrentHydration()) return;
        if (idbNodes && Object.keys(idbNodes).length) {
          setNodesData((prev) => {
            if (!isCurrentHydration()) return prev;
            let changed = false;
            const next = { ...prev };
            for (const [k, v] of Object.entries(idbNodes)) {
              if (!next[k]) {
                // A pin may have changed on another device since this snapshot.
                next[k] = options.viewer ? { ...v, versionDetailsFetchedAt: 0 } : v;
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
        if (idbEdgesUnion && Object.keys(idbEdgesUnion).length) {
          setEdgesUnion((prev) => (isCurrentHydration() ? { ...idbEdgesUnion, ...prev } : prev));
        }
        if (idbEdgesStrict && Object.keys(idbEdgesStrict).length) {
          setEdgesStrict((prev) => (isCurrentHydration() ? { ...idbEdgesStrict, ...prev } : prev));
        }
      } catch {
        // Ignore IDB errors; keep in-memory state only.
      } finally {
        if (isCurrentHydration()) setHydratedScope(hydrationScope);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [options.edgesStrictKey, options.edgesUnionKey, options.storageNS, options.viewer]);

  useEffect(() => {
    if (!USE_INDEXEDDB_CACHE || !isIndexedDBSupported()) return;
    const storageKey = `${options.storageNS}::nodesData`;
    const revision = captureTreeNodesPersistenceRevision(storageKey);
    const handle = setTimeout(() => {
      writeTreeNodesSnapshot(storageKey, nodesData, revision).catch(() => {});
    }, 200);
    return () => clearTimeout(handle);
  }, [nodesData, options.storageNS]);

  useEffect(() => {
    if (!USE_INDEXEDDB_CACHE || !isIndexedDBSupported()) return;
    const handle = setTimeout(() => {
      writeBlob(options.edgesUnionKey, edgesUnion).catch(() => {});
    }, 200);
    return () => clearTimeout(handle);
  }, [edgesUnion, options.edgesUnionKey]);

  useEffect(() => {
    if (!USE_INDEXEDDB_CACHE || !isIndexedDBSupported()) return;
    const handle = setTimeout(() => {
      writeBlob(options.edgesStrictKey, edgesStrict).catch(() => {});
    }, 200);
    return () => clearTimeout(handle);
  }, [edgesStrict, options.edgesStrictKey]);

  useEffect(() => {
    setRootExists(false);
    setSettled(false);
    committedProgress.current = undefined;
  }, [options.rootId, options.storageNS]);

  useEffect(() => {
    if (options.refreshTick === 0) return;
    if (!options.rootId) {
      setReachableNodeIds([]);
      setLoading(false);
      setRootExists(false);
      setProgress(undefined);
      setSettled(true);
      if (typeof options.rootHash === "string" && options.rootHash) {
        setContractMessage(t("familyTree.status.rootNotFound"));
      }
      return;
    }
    if (!options.contract || !options.api) {
      setLoading(false);
      setSettled(Boolean(options.readerUnavailable));
      setContractMessage(options.readerUnavailable ? t("dataSource.readerUnreachableDetail") : "");
      return;
    }
    if (!idbHydrated) return;

    const runKey = buildTreeFetchRunKey({
      rootId: options.rootId,
      childrenMode: options.childrenMode,
      strictIncludeUnversionedChildren: options.strictIncludeUnversionedChildren,
      trustedSourceFilterEnabled: options.trustedSourceFilterEnabled,
      traversal: options.traversal,
      refreshTick: options.refreshTick,
    });
    if (fetchRunKeyRef.current === runKey) return;

    let cancelled = false;
    const controller = new AbortController();
    const checkAbort = () => {
      if (cancelled || controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
    };

    debugStatsRef.current.edgeCacheHits = { strict: 0, union: 0 };
    debugStatsRef.current.edgeCacheMisses = { strict: 0, union: 0 };
    debugStatsRef.current.lastEdgeFetchAt = {};
    debugStatsRef.current.totalVersionsCacheHits = 0;
    debugStatsRef.current.totalVersionsCacheMisses = 0;
    debugStatsRef.current.lastTotalVersionsFetchAt = undefined;

    const rootId = options.rootId;
    (async () => {
      setLoading(true);
      setSettled(false);
      setContractMessage("");
      setProgress(undefined);
      const load = (): Promise<{
        result: Awaited<ReturnType<typeof readTreeGraph>>;
        anchor?: TreeSnapshotApi["anchor"];
      }> =>
        options.api.withTreeSnapshot(async (api: TreeSnapshotApi) => ({
          anchor: api.anchor,
          result: await readTreeGraph(api, {
            rootId,
            provider: options.provider,
            childrenMode: options.childrenMode,
            strictIncludeUnversionedChildren: options.strictIncludeUnversionedChildren,
            trustedSourceFilterEnabled: options.trustedSourceFilterEnabled,
            hardNodeLimit: getRuntimeFamilyTreeConfig().DEFAULT_HARD_NODE_LIMIT,
            traversal: options.traversal,
            childrenPageLimit: options.childrenPageLimit,
            checkAbort,
            onProgress: (progress) => {
              if (!cancelled) setProgress(progress);
            },
          }),
        }));
      const { result, anchor } = await load().catch((error: unknown) => {
        // A pin or mint receipt may invalidate a graph while the viewer is switching.
        // Only the active build may restart, once, with a fresh block and cache epoch.
        if (cancelled || !(error instanceof InvalidatedSnapshot)) throw error;
        return load();
      });
      if (cancelled) return;
      if (result.status === "failed") {
        const { startup } = result;
        if (startup.status === "rateLimited") {
          setContractMessage(t("familyTree.status.rateLimited"));
        } else if (startup.status === "rootNotFound") {
          setContractMessage(t("familyTree.status.rootNotFound"));
        } else if (startup.status === "networkError") {
          setContractMessage(t("familyTree.status.networkError"));
        } else {
          setContractMessage(t("familyTree.status.contractModeRootNotFound"));
        }
        if (startup.isRootInvalid) {
          setRootExists(false);
          setTrustedFilterActive(false);
          committedProgress.current = undefined;
        }
        setProgress(committedProgress.current);
        if (startup.stage === "root" && !stageLoggedRef.current.has("root_check")) {
          stageLoggedRef.current.add("root_check");
          push(startup.error as any, { stage: "root_check" });
        }
      } else if (result.status === "hidden") {
        committedProgress.current = undefined;
        setRootExists(false);
        setTrustedFilterActive(true);
        setReachableNodeIds([]);
        setProgress({ created: 0, visited: 0, depth: 0 });
        setContractMessage(
          t(
            "familyTree.status.rootNotTrustedEndorsed",
            "The current root version is not endorsed by any recommended source.",
          ),
        );
        fetchRunKeyRef.current = runKey;
      } else {
        // Commit visibility, edges, version details and pins atomically after the final hash check.
        setRootExists(true);
        setTrustedFilterActive(result.filtered);
        setNodesData(result.data);
        setEdgesStrict(result.strict);
        setEdgesUnion(result.union);
        setGraphAnchor(anchor);
        setReachableNodeIds(result.visitedIds);
        setSpouseVersionResolution(result.spouseVersions);
        committedProgress.current = result.progress;
        setProgress(result.progress);
        Object.assign(debugStatsRef.current, result.stats);
        if (result.errors.length && !stageLoggedRef.current.has("nft_details_batch")) {
          stageLoggedRef.current.add("nft_details_batch");
          push(result.errors[0] as any, { stage: "nft_details_batch" });
        }
        fetchRunKeyRef.current = runKey;
      }
      setLoading(false);
      setSettled(true);
    })().catch((error: any) => {
      if (cancelled) return;
      // Snapshot acquisition and final validation happen outside the root preflight.
      // Keep the last validated graph and its counters when a refresh fails.
      const status = classifyTreeSessionConnectionError(error);
      setContractMessage(
        status === "rateLimited"
          ? t("familyTree.status.rateLimited")
          : status === "networkError"
            ? t("familyTree.status.networkError")
            : t("familyTree.status.readFailed"),
      );
      setProgress(committedProgress.current);
      push(error, { stage: "build_session" });
      setLoading(false);
      setSettled(true);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    options.api,
    options.childrenMode,
    options.childrenPageLimit,
    options.contract,
    options.readerUnavailable,
    options.provider,
    push,
    options.refreshTick,
    options.rootHash,
    options.rootId,
    options.storageNS,
    options.rootVersionIndex,
    options.strictIncludeUnversionedChildren,
    t,
    options.traversal,
    options.trustedSourceFilterEnabled,
    idbHydrated,
  ]);

  return {
    idbHydrated,
    nodesData,
    setNodesData,
    nodesDataRef,
    edgesUnion,
    setEdgesUnion,
    edgesStrict,
    setEdgesStrict,
    reachableNodeIds,
    graphAnchor,
    setReachableNodeIds,
    loading,
    setLoading,
    settled,
    setSettled,
    rootExists,
    setRootExists,
    progress,
    setProgress,
    contractMessage,
    setContractMessage,
    endorsementsReady,
    trustedFilterActive,
    spouseVersionResolution,
    debugStatsRef,
    getDebugStats,
  };
}
