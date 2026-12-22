import { makeNodeId, type NodeData } from "./graph";
import type { ParsedNftDetails } from "./personDetailParsers";
import { buildNftDetailsPatch } from "./nodeEnrichment";

const EMPTY_STORY_METADATA = {
  totalRecords: 0,
  totalPayloadLength: 0,
  isSealed: false,
  lastUpdateTime: 0,
  recordsHead: "",
};

export function buildNodeFromNftDetails(tokenId: string, nftRet: ParsedNftDetails): NodeData {
  const id = makeNodeId(nftRet.personHash, Number(nftRet.versionIndex));
  return {
    personHash: nftRet.personHash,
    versionIndex: Number(nftRet.versionIndex),
    id,
    endorsementCount: nftRet.endorsementCount,
    ...buildNftDetailsPatch({
      tokenId: String(tokenId),
      nftRet,
      storyMetadata: EMPTY_STORY_METADATA,
    }),
  };
}
