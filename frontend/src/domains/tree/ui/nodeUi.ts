import type { NodeData, NodeId } from "../../../shared/model";
import {
  birthDateString,
  isMinted,
  nftDisplayName,
  parseNodeId,
  shortHash,
} from "../../../shared/model";

export type NodeUi = {
  id: NodeId;
  personHash: string;
  versionIndex: number;

  minted: boolean;
  avatarTokenId?: string;
  shortHashText: string;
  titleText: string;
  versionText: string;
  versionTextWithTotal: string;

  endorsementCount?: number | string;
  totalVersions?: number;
  fullName?: string;
  gender?: number;
  birthPlace?: string;
  birthDateText?: string;
};

export function getNodeUi(id: NodeId, nodesData: Record<string, NodeData>): NodeUi {
  const parsed = parseNodeId(id);
  const nd = nodesData[id];
  const minted = isMinted(nd);
  const shortHashText = shortHash(parsed.personHash);
  const fullName = minted ? nftDisplayName(nd, nd.tokenId!) : undefined;
  const titleText = minted && fullName ? fullName : shortHashText;
  const versionText = `v${parsed.versionIndex}`;
  const totalVersions = nd?.totalVersions;
  const versionTextWithTotal =
    typeof totalVersions === "number" && totalVersions > 1
      ? `T${totalVersions}:v${parsed.versionIndex}`
      : versionText;

  return {
    id,
    personHash: parsed.personHash,
    versionIndex: parsed.versionIndex,
    minted,
    avatarTokenId: minted && nd.hasAvatar ? nd.tokenId : undefined,
    shortHashText,
    titleText,
    versionText,
    versionTextWithTotal,
    endorsementCount: nd?.endorsementCount,
    totalVersions,
    fullName,
    gender: minted ? nd?.gender : undefined,
    birthPlace: minted ? nd?.birthPlace : undefined,
    birthDateText: minted ? birthDateString(nd) : undefined,
  };
}
