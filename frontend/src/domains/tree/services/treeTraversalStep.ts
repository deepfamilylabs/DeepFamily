import { makeNodeId, parseNodeId, type NodeId } from "../../../shared/model";
import type {
  EdgeStrictEntry,
  EdgeStoreStrict,
  EdgeStoreUnion,
  EdgeUnionEntry,
} from "../model/treeStore";
import { unionParentKey } from "../model/treeStore";
import { mergeChildNodeIds } from "./treeTraversalState";

export async function resolveTreeTraversalChildIds(options: {
  nodeId: NodeId;
  childrenMode: "strict" | "union";
  strictIncludeUnversionedChildren: boolean;
  edgesStrict: EdgeStoreStrict;
  edgesUnion: EdgeStoreUnion;
  loadChildrenStrict: (nodeId: NodeId) => Promise<EdgeStrictEntry>;
  loadChildrenUnion: (personHash: string) => Promise<EdgeUnionEntry>;
  onStrictCacheHit?: () => void;
  onStrictCacheMiss?: () => void;
  onUnionCacheHit?: () => void;
  onUnionCacheMiss?: () => void;
}): Promise<{
  childIds: NodeId[];
  strictUpserts: EdgeStoreStrict;
  unionUpserts: EdgeStoreUnion;
}> {
  const strictUpserts: EdgeStoreStrict = {};
  const unionUpserts: EdgeStoreUnion = {};

  if (options.childrenMode === "strict") {
    let entry: EdgeStrictEntry;
    const cached = options.edgesStrict[options.nodeId];
    if (cached) {
      options.onStrictCacheHit?.();
      entry = cached;
    } else {
      options.onStrictCacheMiss?.();
      entry = await options.loadChildrenStrict(options.nodeId);
      strictUpserts[options.nodeId] = entry;
    }

    let childIds = entry.childIds;
    if (options.strictIncludeUnversionedChildren) {
      const { personHash } = parseNodeId(options.nodeId);
      const zeroKey = makeNodeId(personHash, 0);
      let zeroEntry: EdgeStrictEntry;
      const cachedZero = options.edgesStrict[zeroKey];
      if (cachedZero) {
        options.onStrictCacheHit?.();
        zeroEntry = cachedZero;
      } else {
        options.onStrictCacheMiss?.();
        zeroEntry = await options.loadChildrenStrict(zeroKey);
        strictUpserts[zeroKey] = zeroEntry;
      }
      if (zeroEntry.childIds.length) {
        childIds = mergeChildNodeIds(childIds, zeroEntry.childIds);
      }
    }

    return { childIds, strictUpserts, unionUpserts };
  }

  const { personHash } = parseNodeId(options.nodeId);
  const parentKey = unionParentKey(personHash);
  let entry: EdgeUnionEntry;
  const cached = options.edgesUnion[parentKey];
  if (cached) {
    options.onUnionCacheHit?.();
    entry = cached;
  } else {
    options.onUnionCacheMiss?.();
    entry = await options.loadChildrenUnion(personHash);
    unionUpserts[parentKey] = entry;
  }

  return { childIds: entry.childIds, strictUpserts, unionUpserts };
}
