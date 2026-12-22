import { makeNodeId, type NodeData } from "./graph";

export interface NodeKeyMinimal {
  personHash: string;
  versionIndex: number;
}

export type PinChange = NodeKeyMinimal & { account: string; pinnedTokenId: string };
export type VersionTokenChange = PinChange | (NodeKeyMinimal & { tokenId: string; receipt?: unknown });

export function resolveSelectedNodeData(
  nodesData: Record<string, NodeData>,
  selected: NodeKeyMinimal | null,
): NodeData | null {
  if (!selected) return null;
  return nodesData[makeNodeId(selected.personHash, selected.versionIndex)] || null;
}

/** Adds what only a detail read returns to the tree's node, while both show the same NFT. */
export function keepReadDetail(treeNode: NodeData | null, detail: NodeData): NodeData {
  if (!treeNode) return detail;
  if (treeNode.tokenId !== detail.tokenId) return treeNode;
  const known = Object.entries(treeNode).filter(([, value]) => value !== undefined);
  return { ...detail, ...Object.fromEntries(known) };
}

/** Commit the complete read atomically. A newer tree refresh wins even for the same NFT. */
export function mergeReadNode(
  nodesData: Record<string, NodeData>,
  node: NodeData,
): Record<string, NodeData> {
  const current = nodesData[node.id];
  if ((current?.versionDetailsFetchedAt ?? 0) > (node.versionDetailsFetchedAt ?? 0)) return nodesData;
  if (!current || current.tokenId !== node.tokenId) {
    return { ...nodesData, [node.id]: { totalVersions: current?.totalVersions, ...node } };
  }
  if (node.profileUnavailable) {
    // A failed optional read cannot invalidate a previously verified profile,
    // owner or archive. Keep those values while marking the profile unavailable.
    const defined = Object.fromEntries(
      Object.entries(node).filter(([, value]) => value !== undefined),
    );
    return { ...nodesData, [node.id]: { ...current, ...defined } };
  }
  const next: NodeData = { ...current, ...node };
  next.profileUnavailable = undefined;
  // A successful archive always returns metadata, even for an empty archive.
  // Undefined metadata on a profile success therefore means the archive read failed.
  if (node.storyMetadata === undefined) {
    if (next.storyMetadata === undefined) next.storyMetadata = current.storyMetadata;
    if (next.storyRecords === undefined) next.storyRecords = current.storyRecords;
    if (next.storyFetchedAt === undefined) next.storyFetchedAt = current.storyFetchedAt;
    if (next.nftPublicStory === undefined) next.nftPublicStory = current.nftPublicStory;
    if (next.nftPublicStoryTitle === undefined) {
      next.nftPublicStoryTitle = current.nftPublicStoryTitle;
    }
  }
  if (node.owner === undefined) next.owner = current.owner;
  return { ...nodesData, [node.id]: next };
}
