import { parseNodeId, type NodeId } from "../../../shared/model";
import type { EdgeStrictEntry, EdgeUnionEntry } from "../model/treeStore";

export interface TreeSessionEdgeApi {
  listChildrenStrictAll: (
    parentHash: string,
    parentVersionIndex: number,
    options: { pageLimit: number; checkAbort?: () => void },
  ) => Promise<NodeId[]>;
  listChildrenUnionAll: (
    parentHash: string,
    options: {
      pageLimit: number;
      checkAbort?: () => void;
      onTotalVersions?: (totalVersions: number) => void;
    },
  ) => Promise<{ childIds: NodeId[]; totalVersions: number }>;
}

export function createTreeSessionEdgeLoaders(options: {
  api: TreeSessionEdgeApi | null;
  childrenPageLimit: number;
  checkAbort: () => void;
  onStrictFetched?: (fetchedAt: number) => void;
  onUnionFetched?: (fetchedAt: number) => void;
  onTotalVersions?: (personHash: string, totalVersions: number) => void;
}) {
  const loadChildrenStrict = async (nodeId: NodeId): Promise<EdgeStrictEntry> => {
    if (!options.api) throw new Error("Contract not ready");

    const { personHash, versionIndex } = parseNodeId(nodeId);
    const childIds = await options.api.listChildrenStrictAll(personHash, Number(versionIndex), {
      pageLimit: options.childrenPageLimit,
      checkAbort: options.checkAbort,
    });
    const fetchedAt = Date.now();
    options.onStrictFetched?.(fetchedAt);
    return { childIds, fetchedAt, totalCount: childIds.length };
  };

  const loadChildrenUnion = async (personHash: string): Promise<EdgeUnionEntry> => {
    if (!options.api) throw new Error("Contract not ready");

    options.checkAbort();
    const { childIds, totalVersions } = await options.api.listChildrenUnionAll(personHash, {
      pageLimit: options.childrenPageLimit,
      checkAbort: options.checkAbort,
      onTotalVersions: (tv) => {
        if (tv > 0) options.onTotalVersions?.(personHash, tv);
      },
    });
    const fetchedAt = Date.now();
    options.onUnionFetched?.(fetchedAt);
    return { childIds, fetchedAt, totalVersions };
  };

  return { loadChildrenStrict, loadChildrenUnion };
}
