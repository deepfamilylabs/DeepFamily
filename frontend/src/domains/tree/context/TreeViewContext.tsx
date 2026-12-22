import React from "react";
import { useTranslation } from "react-i18next";
import { useErrorMonitor } from "./useErrorMonitor";
import { useVizOptions } from "./VizOptionsContext";
import { useTreeGraphState } from "./useTreeGraphState";
import { useTreeCacheActions } from "./useTreeCacheActions";
import { useTreeRuntime } from "./useTreeRuntime";
import { getTreeQueryPageLimit, isIndexedDbCacheEnabled } from "../../../shared/config/env";
import {
  TreeProviderContexts,
  useTreeDebugData,
  useTreeGraphData,
  useTreeMutations,
  useTreeNodeAccess,
  useTreeStatus,
  type TreeDebugValue,
  type TreeGraphDataValue,
  type TreeMutationsValue,
  type TreeNodeAccessValue,
  type TreeStatusValue,
} from "./treeContexts";
const USE_INDEXEDDB_CACHE = isIndexedDbCacheEnabled();
const CHILDREN_PAGE_LIMIT = getTreeQueryPageLimit();

export function TreeViewProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const { traversal, childrenMode, strictIncludeUnversionedChildren, trustedSourceFilterEnabled } =
    useVizOptions();
  const { errors, push } = useErrorMonitor();
  const runtime = useTreeRuntime();
  const {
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
    settled,
    rootExists,
    progress,
    setProgress,
    contractMessage,
    endorsementsReady,
    trustedFilterActive,
    spouseVersionResolution,
    getDebugStats,
  } = useTreeGraphState({
    rootId: runtime.rootId,
    viewer: runtime.viewer,
    readerUnavailable: runtime.readerUnavailable,
    rootHash: runtime.rootHash,
    rootVersionIndex: runtime.rootVersionIndex,
    provider: runtime.provider,
    contract: runtime.contract,
    api: runtime.api,
    queryCacheRef: runtime.queryCacheRef,
    storageNS: runtime.storageNS,
    edgesUnionKey: runtime.edgesUnionKey,
    edgesStrictKey: runtime.edgesStrictKey,
    refreshTick: runtime.refreshTick,
    traversal,
    childrenMode,
    strictIncludeUnversionedChildren,
    trustedSourceFilterEnabled,
    childrenPageLimit: CHILDREN_PAGE_LIMIT,
    t,
    push,
  });

  const {
    clearAllCaches,
    invalidateTreeRootCache,
    invalidateByTx,
    bumpEndorsementCount,
    refreshVersionTokens,
    mergeNodeDetail,
  } = useTreeCacheActions({
    api: runtime.api,
    contractAddress: runtime.contractAddress,
    eventInterfaceRef: runtime.eventInterfaceRef,
    queryCacheRef: runtime.queryCacheRef,
    nodesDataRef,
    setNodesData,
    setEdgesUnion,
    setEdgesStrict,
    setReachableNodeIds,
    setProgress,
    refresh: runtime.refresh,
    storageNS: runtime.storageNS,
    edgesUnionKey: runtime.edgesUnionKey,
    edgesStrictKey: runtime.edgesStrictKey,
    useIndexedDbCache: USE_INDEXEDDB_CACHE,

  });

  const graphValue: TreeGraphDataValue = {
    rootId: runtime.rootId,
    rootExists,
    reachableNodeIds,
    graphAnchor,
    endorsementsReady,
    trustedFilterActive,
    spouseVersionResolution,
    nodesData,
    edgesUnion,
    edgesStrict,
  };

  const statusValue: TreeStatusValue = {
    loading,
    settled,
    progress,
    contractMessage,
    refresh: runtime.refresh,
    invalidateTreeRootCache,
    errors,
    clearAllCaches,
  };

  const nodeAccessValue: TreeNodeAccessValue = {
    getStoryPreviews: runtime.api?.getStoryPreviews,
  };

  const mutationsValue: TreeMutationsValue = {
    clearAllCaches,
    bumpEndorsementCount,
    invalidateByTx,
    refreshVersionTokens,
    mergeNodeDetail,
  };

  const debugValue: TreeDebugValue = { getDebugStats };

  return (
    <TreeProviderContexts
      graph={graphValue}
      status={statusValue}
      nodeAccess={nodeAccessValue}
      mutations={mutationsValue}
      debug={debugValue}
    >
      {children}
    </TreeProviderContexts>
  );
}
export { useTreeDebugData, useTreeGraphData, useTreeMutations, useTreeNodeAccess, useTreeStatus };
