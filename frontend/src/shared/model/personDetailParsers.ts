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
  endorsementCount: number;
  latestTokenId: string;
  pinnedTokenId: string;
  displayTokenId: string;
  tokenCount?: number;
}

export interface ParsedNftDetails {
  personHash: string;
  versionIndex: number;
  version: VersionStructFields;
  core: CoreInfoFields;
  endorsementCount?: number;
  nftTokenURI?: string;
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

export function parseCoreInfo(coreInfo: any): CoreInfoFields {
  if (!coreInfo) return {};
  const fullName = coreInfo?.supplementInfo?.fullName;
  const gender =
    coreInfo?.basicInfo?.gender !== undefined ? Number(coreInfo.basicInfo.gender) : undefined;
  const birthYear =
    coreInfo?.basicInfo?.birthYear !== undefined ? Number(coreInfo.basicInfo.birthYear) : undefined;
  const birthMonth =
    coreInfo?.basicInfo?.birthMonth !== undefined
      ? Number(coreInfo.basicInfo.birthMonth)
      : undefined;
  const birthDay =
    coreInfo?.basicInfo?.birthDay !== undefined ? Number(coreInfo.basicInfo.birthDay) : undefined;
  const birthPlace = coreInfo?.supplementInfo?.birthPlace;
  const isBirthBC =
    coreInfo?.basicInfo?.isBirthBC !== undefined
      ? Boolean(coreInfo.basicInfo.isBirthBC)
      : undefined;
  const deathYear =
    coreInfo?.supplementInfo?.deathYear !== undefined
      ? Number(coreInfo.supplementInfo.deathYear)
      : undefined;
  const deathMonth =
    coreInfo?.supplementInfo?.deathMonth !== undefined
      ? Number(coreInfo.supplementInfo.deathMonth)
      : undefined;
  const deathDay =
    coreInfo?.supplementInfo?.deathDay !== undefined
      ? Number(coreInfo.supplementInfo.deathDay)
      : undefined;
  const deathPlace = coreInfo?.supplementInfo?.deathPlace;
  const isDeathBC =
    coreInfo?.supplementInfo?.isDeathBC !== undefined
      ? Boolean(coreInfo.supplementInfo.isDeathBC)
      : undefined;
  const nftPublicStory = undefined; // Public biography is read from the Archive.
  return {
    fullName,
    gender,
    birthYear,
    birthMonth,
    birthDay,
    birthPlace,
    isBirthBC,
    deathYear,
    deathMonth,
    deathDay,
    deathPlace,
    isDeathBC,
    nftPublicStory,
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
    endorsementCount: Number(version?.endorsementCount ?? version?.[6] ?? 0),
    latestTokenId,
    pinnedTokenId,
    displayTokenId: resolveDisplayTokenId(latestTokenId, pinnedTokenId),
    tokenCount: Number(ret?.tokenCount ?? ret?.[2] ?? 0),
  };
}

export function parseNftDetailsResult(ret: any): ParsedNftDetails {
  const rawVersion = ret?.version ?? ret?.[0];
  const version = parseVersionStruct(rawVersion);
  if (!version.personHash || !version.versionIndex) throw new Error("NFT version is missing");
  return {
    personHash: version.personHash,
    versionIndex: Number(version.versionIndex),
    version,
    core: parseCoreInfo(ret?.coreInfo ?? ret?.[1]),
    endorsementCount: Number(rawVersion.endorsementCount ?? rawVersion[6] ?? 0),
    nftTokenURI: ret?.nftTokenURI ?? ret?.[2],
    cumulativeEndorsementCount: BigInt(ret?.cumulativeEndorsementCount ?? ret?.[3] ?? 0),
  };
}
