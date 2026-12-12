import { QueryCache } from "../cache/QueryCache";
import { nftKey, storyKey, vdKey } from "../cache/queryKeys";
import {
  parseVersionDetailsResult,
  resolveDisplayTokenId,
  parseNftDetailsResult,
  type ParsedVersionDetails,
  type ParsedNftDetails,
  type DetailQueryOptions,
} from "../model/personDetailParsers";
import type { StoryRecord, StoryMetadata } from "../model";
import { ethers } from "ethers";
import {
  readStoryRecord,
  computeStoryRecordHash,
  STORY_BIOGRAPHY_SCHEMA_ID,
} from "@deepfamily/protocol-core";

export type { ParsedVersionDetails, ParsedNftDetails, DetailQueryOptions };

export interface VersionTokenRow {
  tokenId: string;
  owner: string;
  cumulativeEndorsementCount: bigint;
}

export interface VersionTokenPage {
  rows: VersionTokenRow[];
  totalCount: number;
  hasMore: boolean;
  nextOffset: number;
}

export interface PersonReadGateway {
  getVersionDetails: (
    personHash: string,
    versionIndex: number,
    options?: DetailQueryOptions,
  ) => Promise<ParsedVersionDetails>;
  getNFTDetails: (tokenId: string, options?: DetailQueryOptions) => Promise<ParsedNftDetails>;
  listVersionTokens: (
    personHash: string,
    versionIndex: number,
    offset: number,
    limit: number,
  ) => Promise<VersionTokenPage>;
  getStoryMetadata: (tokenId: string, options?: DetailQueryOptions) => Promise<StoryMetadata>;
  getStoryRecords: (tokenId: string, offset: number, limit: number) => Promise<StoryRecord[]>;
  listVersionEndorsements: (
    personHash: string,
    offset: number,
    limit: number,
  ) => Promise<{
    versionIndices: number[];
    endorsementCounts: number[];
    latestTokenIds: number[];
    displayTokenIds: number[];
    tokenCounts: number[];
    totalVersions: number;
    hasMore: boolean;
    nextOffset: number;
  }>;
  listPersonVersionsPage: (
    personHash: string,
    offset: number,
    limit: number,
  ) => Promise<{
    versions: { versionIndex: number; addedBy: string; timestamp: number }[];
    totalVersions: number;
    hasMore: boolean;
    nextOffset: number;
  }>;
  listTokenUriHistory: (
    tokenId: string | number,
    offset: number,
    limit: number,
  ) => Promise<{
    uris: string[];
    totalCount: number;
    hasMore: boolean;
    nextOffset: number;
  }>;
  listStoryRecordsPage: (
    tokenId: string | number,
    offset: number,
    limit: number,
  ) => Promise<{
    records: StoryRecord[];
    totalRecords: number;
    hasMore: boolean;
    nextOffset: number;
  }>;
}

/**
 * Creates a person-domain read gateway.
 *
 * Provides person-scoped readonly operations for version details,
 * NFT details, and story reads behind a domain interface.
 */
export function createPersonReadGateway(
  contract: any,
  queryCache: QueryCache,
  viewer?: string | null,
): PersonReadGateway {
  const overrides = { from: viewer || ethers.ZeroAddress };
  const listVersionTokens = async (
    personHash: string,
    versionIndex: number,
    offset: number,
    limit: number,
  ): Promise<VersionTokenPage> => {
    const [tokenIds, owners, cumulativeEndorsementCounts, totalCount, hasMore, nextOffset] =
      await contract.listVersionTokens(personHash, versionIndex, offset, limit);
    return {
      rows: tokenIds.map((tokenId: bigint, index: number) => ({
        tokenId: tokenId.toString(),
        owner: String(owners[index]),
        cumulativeEndorsementCount: BigInt(cumulativeEndorsementCounts[index]),
      })),
      totalCount: Number(totalCount),
      hasMore,
      nextOffset: Number(nextOffset),
    };
  };
  const getVersionDetails = async (
    personHash: string,
    versionIndex: number,
    options?: DetailQueryOptions,
  ): Promise<ParsedVersionDetails> => {
    const key = vdKey(personHash, versionIndex, viewer);
    const ttlMs = options?.ttlMs ?? 0;
    // Fire cache hooks before delegating to fetchQuery
    if (ttlMs > 0) {
      const cached = queryCache.get<ParsedVersionDetails>(key, ttlMs);
      if (cached) {
        options?.onCacheHit?.();
        return cached;
      }
      options?.onCacheMiss?.();
    }

    return queryCache.fetchQuery(
      key,
      async () => {
        const ret = await contract.getVersionDetails(personHash, Number(versionIndex), overrides);
        const parsed = parseVersionDetailsResult(ret);
        options?.onFetched?.();
        return parsed;
      },
      ttlMs,
    );
  };

  const getNFTDetails = async (
    tokenId: string,
    options?: DetailQueryOptions,
  ): Promise<ParsedNftDetails> => {
    const key = nftKey(tokenId);
    const ttlMs = options?.ttlMs ?? 0;
    if (ttlMs > 0) {
      if (queryCache.get<ParsedNftDetails>(key, ttlMs)) options?.onCacheHit?.();
      else options?.onCacheMiss?.();
    }

    const details = await queryCache.fetchQuery(
      key,
      async () => {
        const parsed = parseNftDetailsResult(await contract.getNFTDetails(tokenId));
        options?.onFetched?.();
        return parsed;
      },
      ttlMs,
    );

    // Cache verified biographies separately so an archive failure can be retried on a core cache hit.
    try {
      const biography = await queryCache.fetchQuery(
        key + ":biography",
        async () => {
          const { records } = await contract.listStoryRecords(tokenId, 0, 1);
          const initial = records[0];
          if (initial?.schemaId !== STORY_BIOGRAPHY_SCHEMA_ID) return null;
          const [record] = await hydrateStoryRecords(tokenId, 0, [initial]);
          if (record.unsupportedSchema) return { biographyUnavailable: true };
          return { nftPublicStory: record.content, nftPublicStoryTitle: record.title };
        },
        ttlMs,
      );
      return biography ? { ...details, core: { ...details.core, ...biography } } : details;
    } catch {
      return { ...details, core: { ...details.core, biographyUnavailable: true } };
    }
  };

  const getStoryMetadata = async (
    tokenId: string,
    options?: DetailQueryOptions,
  ): Promise<StoryMetadata> => {
    const key = storyKey(tokenId) + ":meta";
    const ttlMs = options?.ttlMs ?? 0;
    // Fire cache hooks before delegating to fetchQuery
    if (ttlMs > 0) {
      const cached = queryCache.get<StoryMetadata>(key, ttlMs);
      if (cached) {
        options?.onCacheHit?.();
        return cached;
      }
      options?.onCacheMiss?.();
    }

    return queryCache.fetchQuery(
      key,
      async () => {
        const ret = await contract.getStoryState(tokenId);
        const metadata: StoryMetadata = {
          totalRecords: Number(ret.totalRecords),
          totalPayloadLength: Number(ret.totalPayloadLength),
          isSealed: Boolean(ret.isSealed),
          lastUpdateTime: Number(ret.lastUpdateTime),
          recordsHead: String(ret.recordsHead),
        };
        if (metadata.totalRecords > 0) {
          const initial = await contract.getStoryRecordRef(tokenId, 0);
          if (initial.schemaId === STORY_BIOGRAPHY_SCHEMA_ID) {
            metadata.biographyPayloadLength = Number(initial.blob.payloadLength);
          }
        }
        options?.onFetched?.();
        return metadata;
      },
      ttlMs,
    );
  };

  const hydrateStoryRecords = async (
    tokenId: string | number,
    offset: number,
    records: any[],
  ): Promise<StoryRecord[]> => {
    if (records.length === 0) return [];
    const provider = contract.runner?.provider ?? contract.runner;
    const [network, archive] = await Promise.all([provider.getNetwork(), contract.ARCHIVE()]);
    return Promise.all(
      records.map(async (ref, position) => {
        const verified = await readStoryRecord({
          getCode: (address, blockTag) => provider.getCode(address, blockTag),
          recordRef: {
            blob: {
              pointer: ref.blob.pointer,
              payloadHash: ref.blob.payloadHash,
              payloadLength: ref.blob.payloadLength,
              segmentCount: ref.blob.segmentCount,
            },
            schemaId: ref.schemaId,
            author: ref.author,
            timestamp: ref.timestamp,
          },
        });
        const index = offset + position;
        return {
          recordIndex: index,
          payloadHash: verified.payloadHash,
          title: verified.decoded?.title ?? "",
          content: verified.decoded?.content ?? "",
          recordType: verified.decoded?.recordType ?? 0,
          attachmentURI: verified.decoded?.attachmentURI ?? "",
          timestamp: Number(ref.timestamp),
          author: ref.author,
          schemaId: ref.schemaId,
          unsupportedSchema: verified.decoded === null,
          rawPayload: ethers.hexlify(verified.payload),
          payloadLength: verified.payloadLength,
          segmentCount: verified.segmentCount,
          recordHash: computeStoryRecordHash({
            chainId: network.chainId,
            archive,
            tokenId,
            index,
            schemaId: ref.schemaId,
            payloadHash: verified.payloadHash,
            payloadLength: verified.payloadLength,
            author: ref.author,
            timestamp: ref.timestamp,
          }),
        };
      }),
    );
  };

  const getStoryRecords = async (
    tokenId: string,
    offset: number,
    limit: number,
  ): Promise<StoryRecord[]> => {
    const result = await contract.listStoryRecords(tokenId, offset, limit);
    return hydrateStoryRecords(tokenId, offset, Array.from(result.records));
  };

  const listVersionEndorsements = async (personHash: string, offset: number, limit: number) => {
    const out = await contract.listVersionEndorsements(personHash, offset, limit, overrides);
    const latest = Array.from(out.latestTokenIds ?? out[2], String);
    const pins = out.pinnedTokenIds ?? out[7];
    return {
      versionIndices: Array.from(out?.[0] || []).map(Number),
      endorsementCounts: Array.from(out?.[1] || []).map(Number),
      latestTokenIds: latest.map(Number),
      displayTokenIds: latest.map((id, i) => Number(resolveDisplayTokenId(id, String(pins?.[i] ?? 0)))),
      tokenCounts: Array.from(out[6]).map(Number),
      totalVersions: Number(out?.[3] || 0),
      hasMore: Boolean(out?.[4]),
      nextOffset: Number(out?.[5] || 0),
    };
  };

  /** Version rows carry who submitted each version and when; endorsement counts
   *  and mint state come from listVersionEndorsements over the same window. */
  const listPersonVersionsPage = async (personHash: string, offset: number, limit: number) => {
    const out = await contract.listPersonVersions(personHash, offset, limit);
    const rows: any[] = Array.from(out?.[0] || []);
    return {
      versions: rows.map((row) => ({
        versionIndex: Number(row?.versionIndex ?? row?.[3] ?? 0),
        addedBy: String(row?.addedBy ?? row?.[7] ?? ""),
        timestamp: Number(row?.timestamp ?? row?.[8] ?? 0),
      })),
      totalVersions: Number(out?.[1] || 0),
      hasMore: Boolean(out?.[2]),
      nextOffset: Number(out?.[3] || 0),
    };
  };

  const listTokenUriHistory = async (tokenId: string | number, offset: number, limit: number) => {
    const out = await contract.listTokenURIHistory(tokenId, offset, limit);
    return {
      uris: Array.from(out?.[0] || []).map(String),
      totalCount: Number(out?.[1] || 0),
      hasMore: Boolean(out?.[2]),
      nextOffset: Number(out?.[3] || 0),
    };
  };

  const listStoryRecordsPage = async (tokenId: string | number, offset: number, limit: number) => {
    const out = await contract.listStoryRecords(tokenId, offset, limit);
    return {
      records: await hydrateStoryRecords(tokenId, offset, Array.from(out.records)),
      totalRecords: Number(out.totalRecords),
      hasMore: Boolean(out.hasMore),
      nextOffset: Number(out.nextOffset),
    };
  };

  return {
    getVersionDetails,
    getNFTDetails,
    listVersionTokens,
    getStoryMetadata,
    getStoryRecords,
    listVersionEndorsements,
    listPersonVersionsPage,
    listTokenUriHistory,
    listStoryRecordsPage,
  };
}
