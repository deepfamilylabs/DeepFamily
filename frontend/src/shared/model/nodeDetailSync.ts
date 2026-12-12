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

export function resolveNodeDetailTokenId(
  versionTokenId: string | null | undefined,
  selectedNodeTokenId: string | null | undefined,
): string | null {
  const tokenId = versionTokenId || selectedNodeTokenId || null;
  return tokenId && tokenId !== "0" ? tokenId : null;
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
