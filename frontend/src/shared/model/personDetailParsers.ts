import { chainUint, safeIndex } from "./chainUint";

export type CacheHook = () => void;

export interface DetailQueryOptions {
  ttlMs?: number;
  onCacheHit?: CacheHook;
  onCacheMiss?: CacheHook;
  onFetched?: CacheHook;
}

export interface VersionStructFields {
  personHash?: string;
  versionIndex?: string;
  fatherHash?: string;
  motherHash?: string;
  fatherVersionIndex?: string;
  motherVersionIndex?: string;
  addedBy?: string;
  timestamp?: number;
}

export interface CoreInfoFields {
  nickname?: string;
  hasAvatar?: boolean;
  disclosureMask?: number;
  fullName?: string;
  gender?: number;
  birthYear?: number;
  birthMonth?: number;
  birthDay?: number;
  birthPlace?: string;
  isBirthBC?: boolean;
  deathYear?: number;
  deathMonth?: number;
  deathDay?: number;
  deathPlace?: string;
  isDeathBC?: boolean;
  nftPublicStory?: string;
  nftPublicStoryTitle?: string;
  biographyUnavailable?: boolean;
}

export interface ParsedVersionDetails {
  version: VersionStructFields;
  endorsementCount: number | string;
  latestTokenId: string;
  pinnedTokenId: string;
  displayTokenId: string;
  tokenCount?: number | string;
}

export interface ParsedNftDetails {
  personHash: string;
  versionIndex: number;
  version: VersionStructFields;
  core: CoreInfoFields;
  endorsementCount?: number | string;
  cumulativeEndorsementCount?: bigint;
}

export function parseVersionStruct(versionStruct: any): VersionStructFields {
  if (!versionStruct) return {};
  const personHash = versionStruct.personHash || versionStruct[0];
  const versionIndexRaw =
    versionStruct.versionIndex !== undefined ? versionStruct.versionIndex : versionStruct[3];
  const fatherHash = versionStruct.fatherHash || versionStruct[1];
  const motherHash = versionStruct.motherHash || versionStruct[2];
  const fatherVersionIndex =
    versionStruct.fatherVersionIndex !== undefined
      ? versionStruct.fatherVersionIndex.toString()
      : versionStruct[4] !== undefined
        ? versionStruct[4].toString()
        : undefined;
  const motherVersionIndex =
    versionStruct.motherVersionIndex !== undefined
      ? versionStruct.motherVersionIndex.toString()
      : versionStruct[5] !== undefined
        ? versionStruct[5].toString()
        : undefined;
  const addedBy = versionStruct.addedBy || versionStruct[7];
  const timestampRaw =
    versionStruct.timestamp !== undefined ? versionStruct.timestamp : versionStruct[8];
  const timestamp =
    timestampRaw !== undefined && timestampRaw !== null ? Number(timestampRaw) : undefined;
  return {
    personHash,
    versionIndex:
      versionIndexRaw !== undefined && versionIndexRaw !== null
        ? versionIndexRaw.toString()
        : undefined,
    fatherHash,
    motherHash,
    fatherVersionIndex,
    motherVersionIndex,
    addedBy,
    timestamp,
  };
}

/** A zero bit always means hidden, even when the same person's previous NFT disclosed it. */
export function parseNftProfile(profile: any): CoreInfoFields {
  const mask = Number(profile?.disclosureMask ?? profile?.[1]);
  if (!Number.isSafeInteger(mask) || mask < 0 || mask > 1023) {
    throw new Error("Invalid NFT disclosure mask");
  }
  const nickname = profile.nickname ?? profile[0];
  const identity = profile.identity ?? profile[2];
  const supplement = profile.supplement ?? profile[3];
  const avatar = profile.avatar ?? profile[4];
  const avatarLength = avatar?.payloadLength ?? avatar?.[2];
  const visible = (bit: number) => (mask & (1 << bit)) !== 0;
  return {
    disclosureMask: mask,
    hasAvatar: avatarLength == null ? undefined : Number(avatarLength) > 0,
    nickname: typeof nickname === "string" && nickname ? nickname : undefined,
    fullName: visible(0) ? (identity.fullName ?? identity[0]) || undefined : undefined,
    gender: visible(1) ? Number(identity.gender ?? identity[1]) : undefined,
    isBirthBC: visible(2) ? Boolean(identity.isBirthBC ?? identity[2]) : undefined,
    birthYear: visible(2) ? Number(identity.birthYear ?? identity[3]) : undefined,
    birthMonth: visible(3) ? Number(identity.birthMonth ?? identity[4]) : undefined,
    birthDay: visible(4) ? Number(identity.birthDay ?? identity[5]) : undefined,
    birthPlace: visible(5) ? supplement.birthPlace ?? supplement[0] : undefined,
    isDeathBC: visible(6) ? Boolean(supplement.isDeathBC ?? supplement[1]) : undefined,
    deathYear: visible(6) ? Number(supplement.deathYear ?? supplement[2]) : undefined,
    deathMonth: visible(7) ? Number(supplement.deathMonth ?? supplement[3]) : undefined,
    deathDay: visible(8) ? Number(supplement.deathDay ?? supplement[4]) : undefined,
    deathPlace: visible(9) ? supplement.deathPlace ?? supplement[5] : undefined,
  };
}

export function resolveDisplayTokenId(latestTokenId: string, pinnedTokenId: string): string {
  return pinnedTokenId === "0" ? latestTokenId : pinnedTokenId;
}

export function parseVersionDetailsResult(ret: any): ParsedVersionDetails {
  const latestTokenId = String(ret?.latestTokenId ?? ret?.[1] ?? 0);
  const pinnedTokenId = String(ret?.pinnedTokenId ?? ret?.[3] ?? 0);
  const version = ret?.version ?? ret?.[0];
  return {
    version: parseVersionStruct(version),
    endorsementCount: chainUint(version?.endorsementCount ?? version?.[6] ?? 0),
    latestTokenId,
    pinnedTokenId,
    displayTokenId: resolveDisplayTokenId(latestTokenId, pinnedTokenId),
    tokenCount: chainUint(ret?.tokenCount ?? ret?.[2] ?? 0),
  };
}

export function parseNftDetailsResult(ret: any): ParsedNftDetails {
  const rawVersion = ret?.version ?? ret?.[0];
  const version = parseVersionStruct(rawVersion);
  if (!version.personHash || !version.versionIndex) throw new Error("NFT version is missing");
  return {
    personHash: version.personHash,
    versionIndex: safeIndex(version.versionIndex),
    version,
    core: { ...parseNftProfile(ret?.profile ?? ret?.[1]), nftPublicStory: undefined },
    endorsementCount: chainUint(rawVersion.endorsementCount ?? rawVersion[6] ?? 0),
    cumulativeEndorsementCount: BigInt(ret?.cumulativeEndorsementCount ?? ret?.[2] ?? 0),
  };
}
