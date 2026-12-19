import { makeNodeId, type NodeData } from "./graph";
import type { ParsedNftDetails, ParsedVersionDetails } from "./personDetailParsers";
import {
  applyNodeEnrichmentPatches,
  buildNftDetailsPatch,
  buildVersionDetailsPatch,
} from "./nodeEnrichment";
import type { StoryDataResult } from "./storyData";

export interface NodeKeyMinimal {
  personHash: string;
  versionIndex: number;
}

export type PinChange = NodeKeyMinimal & { account: string; pinnedTokenId: string };
export type VersionTokenChange = PinChange | (NodeKeyMinimal & { tokenId: string; receipt?: unknown });

export const EMPTY_STORY_METADATA = {
  totalRecords: 0,
  totalPayloadLength: 0,
  isSealed: false,
  lastUpdateTime: 0,
  recordsHead: "",
};

export function resolveSelectedNodeData(
  nodesData: Record<string, NodeData>,
  selected: NodeKeyMinimal | null,
): NodeData | null {
  if (!selected) return null;
  return nodesData[makeNodeId(selected.personHash, selected.versionIndex)] || null;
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

export function applyNodeDetailVersionDetails(options: {
  nodesData: Record<string, NodeData>;
  selected: NodeKeyMinimal;
  parsed: ParsedVersionDetails;
  fetchedAt: number;
}): Record<string, NodeData> {
  const { nodesData, selected, parsed, fetchedAt } = options;
  const id = makeNodeId(selected.personHash, selected.versionIndex);
  const current = nodesData[id];
  const patch = buildVersionDetailsPatch({
    id,
    original: { h: selected.personHash, v: selected.versionIndex },
    parsed,
    current: current ?? undefined,
    versionDetailsFetchedAt: fetchedAt,
  });
  return applyNodeEnrichmentPatches(nodesData, [{ id, patch }]);
}

export function applyNodeDetailNftDetails(options: {
  nodesData: Record<string, NodeData>;
  selected: NodeKeyMinimal;
  tokenId: string;
  nftDetails: ParsedNftDetails;
  storyData?: StoryDataResult | null;
}): Record<string, NodeData> {
  const { nodesData, selected, tokenId, nftDetails, storyData } = options;
  const id = makeNodeId(selected.personHash, selected.versionIndex);
  const current = nodesData[id];
  if (current?.tokenId !== tokenId) return nodesData;
  const storyMetadata = storyData?.metadata ?? current?.storyMetadata ?? EMPTY_STORY_METADATA;
  const nftPatch = buildNftDetailsPatch({
    current: current ?? undefined,
    tokenId,
    nftRet: nftDetails,
    storyMetadata,
  });
  const storyFields = storyData
    ? {
        storyMetadata: storyData.metadata,
        storyRecords: storyData.records,
        storyFetchedAt: storyData.fetchedAt,
      }
    : {};
  return applyNodeEnrichmentPatches(nodesData, [{
    id,
    forTokenId: tokenId,
    patch: { endorsementCount: current.endorsementCount ?? nftDetails.endorsementCount, ...nftPatch, ...storyFields },
  }]);
}
