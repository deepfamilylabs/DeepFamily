import { lostBlock } from "../../../shared/clients/readSnapshot";
import {
  applyNodeEnrichmentPatches,
  fetchNodeEnrichmentBatch,
  makeNodeId,
  parseNodeId,
  type NodeData,
  type NodeId,
} from "../../../shared/model";
import type { TreeSnapshotApi } from "../api/treeReadGateway";
import type { TreeDebugStats } from "../context/types";
import type { EdgeStoreStrict, EdgeStoreUnion } from "../model/treeStore";
import { verifyTreeSessionStartup } from "./treeSessionStartup";
import { createTreeSessionEdgeLoaders } from "./treeSessionEdges";
import { runTreeBuildSession, type TreeBuildSessionProgress } from "./treeTraversalOrchestrator";
import {
  collectParentRefs,
  planSpouseEnrichment,
  resolveBestSpouseVersion,
} from "./spouseEnrichment";

interface GraphQuery {
  rootId: NodeId;
  provider: unknown;
  childrenMode: "strict" | "union";
  strictIncludeUnversionedChildren: boolean;
  trustedSourceFilterEnabled: boolean;
  hardNodeLimit: number;
  traversal: "dfs" | "bfs";
  childrenPageLimit: number;
  checkAbort: () => void;
  onProgress: (progress: TreeBuildSessionProgress) => void;
}

/** All data held here belongs to one attempt. Only progress escapes before validation. */
export async function readTreeGraph(api: TreeSnapshotApi, query: GraphQuery) {
  const { personHash: root, versionIndex: version } = parseNodeId(query.rootId);
  const { checkAbort, childrenPageLimit: pageLimit } = query;
  checkAbort();
  const startup = await verifyTreeSessionStartup({
    provider: query.provider,
    api,
    rootHash: root,
    rootVersionIndex: version,
    versionDetailsTtlMs: 0,
  });
  if (!startup.ok) {
    if (lostBlock(startup.error)) throw startup.error;
    return { status: "failed", startup } as const;
  }

  const accounts = query.trustedSourceFilterEnabled
    ? await api.listTrustedEndorsersAll(root, version, { pageLimit, checkAbort })
    : [];
  const isNodeVisible = accounts.length
    ? (id: NodeId) => {
        const ref = parseNodeId(id);
        return api.isVersionEndorsedByAny(ref.personHash, ref.versionIndex, accounts);
      }
    : undefined;
  if (isNodeVisible && !(await isNodeVisible(query.rootId))) return { status: "hidden" } as const;

  // Entries in IndexedDB may belong to another block. Reuse exact-block RPC
  // results through the snapshot and keep traversal upserts local to this pass.
  const strict: EdgeStoreStrict = {};
  const union: EdgeStoreUnion = {};
  const totals = new Map<string, number>();
  const nodes: Record<string, NodeData> = {};
  const getEdgesStrict = () => strict;
  const getEdgesUnion = () => union;
  const stats: Omit<TreeDebugStats, "inflightCount"> = {
    edgeCacheHits: { strict: 0, union: 0 },
    edgeCacheMisses: { strict: 0, union: 0 },
    lastEdgeFetchAt: {},
    totalVersionsCacheHits: 0,
    totalVersionsCacheMisses: 0,
  };
  const { loadChildrenStrict, loadChildrenUnion } = createTreeSessionEdgeLoaders({
    api,
    getEdgesStrict,
    getEdgesUnion,
    childrenPageLimit: pageLimit,
    checkAbort,
    edgeTtlMs: 0,
    totalVersionsTtlMs: 0,
    onStrictFetched: (at) => {
      stats.lastEdgeFetchAt.strict = at;
    },
    onUnionFetched: (at) => {
      stats.lastEdgeFetchAt.union = at;
    },
    onTotalVersionsCacheHit: () => {
      stats.totalVersionsCacheHits++;
    },
    onTotalVersionsCacheMiss: () => {
      stats.totalVersionsCacheMisses++;
    },
    onTotalVersionsFetched: (at) => {
      stats.lastTotalVersionsFetchAt = at;
    },
    onTotalVersions: (hash, count) => totals.set(hash.toLowerCase(), count),
  });
  const { visitedIds, progress } = await runTreeBuildSession({
    ...query,
    edgeTtlMs: 0,
    getCurrentNodes: () => nodes,
    getCurrentEdgesStrict: getEdgesStrict,
    getCurrentEdgesUnion: getEdgesUnion,
    loadChildrenStrict,
    loadChildrenUnion,
    isNodeVisible,
    onStrictCacheHit: () => {
      stats.edgeCacheHits.strict++;
    },
    onUnionCacheHit: () => {
      stats.edgeCacheHits.union++;
    },
    onStrictCacheMiss: () => {
      stats.edgeCacheMisses.strict++;
    },
    onUnionCacheMiss: () => {
      stats.edgeCacheMisses.union++;
    },
    onCommitNodes: (rows) => {
      Object.assign(nodes, rows);
    },
    onCommitEdgesStrict: (rows) => {
      Object.assign(strict, rows);
    },
    onCommitEdgesUnion: (rows) => {
      Object.assign(union, rows);
    },
  });
  checkAbort();
  if (!totals.has(root.toLowerCase())) {
    totals.set(
      root.toLowerCase(),
      await api.getTotalVersions(root, {
        ttlMs: 0,
        onCacheHit: () => {
          stats.totalVersionsCacheHits++;
        },
        onCacheMiss: () => {
          stats.totalVersionsCacheMisses++;
        },
        onFetched: () => {
          stats.lastTotalVersionsFetchAt = Date.now();
        },
      }),
    );
  }
  const enrich = (targets: { h: string; v: number }[]) =>
    fetchNodeEnrichmentBatch({ targets, api, getCurrentNode: () => undefined });
  const { patches, nftErrors } = await enrich(
    visitedIds.map((id) => {
      const { personHash: h, versionIndex: v } = parseNodeId(id);
      return { h, v };
    }),
  );
  let data = applyNodeEnrichmentPatches(nodes, patches);
  for (const id of visitedIds) {
    const node = data[id];
    const count = node && totals.get(node.personHash.toLowerCase());
    if (count) data[id] = { ...node, totalVersions: count };
  }

  // A v0 parent is resolved against the same active endorsements as the graph.
  const spouseVersions = new Map<string, number>();
  const errors = nftErrors.map(({ error }) => error);
  const plan = await planSpouseEnrichment({
    parentRefs: collectParentRefs(data, visitedIds),
    isFetched: (hash, index) => data[makeNodeId(hash, index)]?.tokenId !== undefined,
    resolution: spouseVersions,
    unresolvable: new Set(),
    resolveBestVersion: async (hash) => {
      checkAbort();
      try {
        return await resolveBestSpouseVersion(hash, (h) =>
          api.listVersionEndorsementsAll(h, { pageLimit, checkAbort }),
        );
      } catch (error) {
        if (lostBlock(error)) throw error;
        checkAbort();
        errors.push(error);
        return null;
      }
    },
  });
  for (const [key, value] of plan.newResolutions) spouseVersions.set(key, value);
  if (plan.targets.length) {
    checkAbort();
    const extra = await enrich(
      plan.targets.map(({ personHash: h, versionIndex: v }) => ({ h, v })),
    );
    data = applyNodeEnrichmentPatches(data, extra.patches);
    errors.push(...extra.nftErrors.map(({ error }) => error));
  }
  checkAbort();
  return {
    status: "ready",
    data,
    visitedIds,
    progress,
    strict,
    union,
    stats,
    filtered: Boolean(isNodeVisible),
    spouseVersions,
    errors,
  } as const;
}
