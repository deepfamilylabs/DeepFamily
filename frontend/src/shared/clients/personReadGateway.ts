import {
  lostBlock,
  createSnapshotReader,
  chainUint,
  safeIndex,
  type Snapshot,
  type ReadCursor,
} from "./readSnapshot";
import { pairKey, profilesAt, versionsAt, personNftsAt } from "./familyBatches";
import type { NodeEnrichmentApi } from "../model/nodeEnrichment";
import type { PersonVersionLookup } from "../model/personVersionTypes";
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
import { buildStoryDataResult, type StoryDataResult } from "../model/storyData";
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
  totalCount: number | string;
  hasMore: boolean;
  nextOffset: number;
}

export interface PersonReadGateway extends NodeEnrichmentApi {
  listVersionOptions: (
    personHash: string,
  ) => Promise<Pick<PersonVersionLookup, "versions" | "totalVersions">>;
  listPersonNfts: (
    personHash: string,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => ReturnType<typeof personNftsAt>;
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
    cursor?: ReadCursor,
  ) => Promise<VersionTokenPage>;
  withStorySnapshot: <T>(
    read: (
      story: Pick<PersonReadGateway, "getStoryMetadata" | "listStoryRecordsPage">,
    ) => Promise<T>,
    cursor?: ReadCursor,
  ) => Promise<T>;
  getCompleteStory: (
    tokenId: string,
    pageSize: number,
    cancelled?: () => boolean,
  ) => Promise<StoryDataResult>;
  getStoryMetadata: (tokenId: string, options?: DetailQueryOptions) => Promise<StoryMetadata>;
  getStoryRecords: (tokenId: string, offset: number, limit: number) => Promise<StoryRecord[]>;
  listVersionEndorsements: (
    personHash: string,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => Promise<{
    versionIndices: number[];
    endorsementCounts: (number | string)[];
    latestTokenIds: (number | string)[];
    displayTokenIds: (number | string)[];
    tokenCounts: (number | string)[];
    totalVersions: number | string;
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
  bound?: Snapshot,
): PersonReadGateway {
  const snapshots = createSnapshotReader(contract, queryCache, viewer, bound);
  const listPersonNfts: PersonReadGateway["listPersonNfts"] = (hash, offset, limit, cursor) =>
    snapshots.page(
      "personNfts:" + hash,
      offset,
      (snapshot) => personNftsAt(snapshot, hash, offset, limit),
      cursor,
    );

  const readNodes: NodeEnrichmentApi["readNodes"] = (targets, needsProfile, cursor) =>
    snapshots.run(async (snapshot) => {
      const pairs = targets.map(({ h, v }) => ({ personHash: h, versionIndex: v }));
      const versions = await versionsAt(snapshot, pairs, viewer, true);
      const selected = targets.map((target) => {
        const result = versions.get(pairKey(target.h, target.v))!;
        if ("error" in result) return { error: result.error };
        const version = result.value;
        if (!version) return {};
        const id = version.displayTokenId;
        return { version, id: id !== "0" && needsProfile(target, id) ? id : undefined };
      });
      const profiles = await profilesAt(
        snapshot,
        selected.flatMap(({ id }) => (id ? [id] : [])),
      );
      return selected.map(({ version, id, error }) => {
        if (!id) return { version, error };
        const profile = profiles.get(id)!;
        return "value" in profile
          ? { version, core: profile.value }
          : { version, error: profile.error };
      });
    }, cursor);

  const listVersionOptions: PersonReadGateway["listVersionOptions"] = (hash) =>
    snapshots.run(async ({ call }) => {
      const versions: PersonVersionLookup["versions"] = [];
      let offset = 0;
      let totalVersions: number | string = 0;
      for (let page = 0; page < 20; ++page) {
        const out = await call("listVersionOptions", hash, offset, 100);
        totalVersions = chainUint(out.totalVersions);
        for (const row of out.items) {
          versions.push({
            versionIndex: safeIndex(row.versionIndex),
            endorsementCount: chainUint(row.endorsementCount),
            tokenId: chainUint(row.latestTokenId),
            addedBy: row.addedBy,
            timestamp: safeIndex(row.timestamp),
          });
        }
        if (!out.hasMore) break;
        const next = safeIndex(out.nextOffset);
        if (next <= offset) throw new Error("Invalid version page");
        offset = next;
      }
      return { versions, totalVersions };
    });
  const listVersionTokens = async (
    personHash: string,
    versionIndex: number,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ): Promise<VersionTokenPage> => {
    const [tokenIds, owners, cumulativeEndorsementCounts, totalCount, hasMore, nextOffset] =
      await snapshots.page(
        `tokens:${personHash}:${versionIndex}`,
        offset,
        ({ call }) => call("listVersionTokens", personHash, versionIndex, offset, limit),
        cursor,
      );
    return {
      rows: tokenIds.map((tokenId: bigint, index: number) => ({
        tokenId: tokenId.toString(),
        owner: String(owners[index]),
        cumulativeEndorsementCount: BigInt(cumulativeEndorsementCounts[index]),
      })),
      totalCount: chainUint(totalCount),
      hasMore,
      nextOffset: safeIndex(nextOffset),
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

    const load = async () => {
      const ret = await snapshots.run(({ call }) =>
        call("getVersionDetails", personHash, versionIndex),
      );
      const parsed = parseVersionDetailsResult(ret);
      options?.onFetched?.();
      return parsed;
    };
    return ttlMs > 0 ? queryCache.fetchQuery(key, load, ttlMs) : load();
  };

  const getNFTDetails = async (
    tokenId: string,
    options?: DetailQueryOptions,
  ): Promise<ParsedNftDetails> => {
    const key = nftKey(tokenId);
    const ttlMs = options?.ttlMs ?? 0;
    return snapshots.run(async (snapshot) => {
      // A cached core and its verified biography must refer to the same block.
      // An archive failure leaves the core usable and the biography retryable.
      const cached = <T>(name: string, read: () => Promise<T>) => {
        if (snapshot.anchor) return snapshot.memo(name, read);
        return ttlMs > 0 ? queryCache.fetchQuery(name, read, ttlMs) : read();
      };
      if (ttlMs > 0 && !snapshot.anchor) {
        if (queryCache.get<ParsedNftDetails>(key, ttlMs)) options?.onCacheHit?.();
        else options?.onCacheMiss?.();
      }
      const details = await cached(key, async () => {
        const parsed = parseNftDetailsResult(await snapshot.call("getNFTDetails", tokenId));
        options?.onFetched?.();
        return parsed;
      });

      try {
        const biography = await cached(key + ":biography", async () => {
          const { records } = await snapshot.call("listStoryRecords", tokenId, 0, 1);
          const initial = records[0];
          if (initial?.schemaId !== STORY_BIOGRAPHY_SCHEMA_ID) return null;
          const [record] = await hydrateStoryRecords(tokenId, 0, [initial], snapshot);
          if (record.unsupportedSchema) return { biographyUnavailable: true };
          return { nftPublicStory: record.content, nftPublicStoryTitle: record.title };
        });
        return biography ? { ...details, core: { ...details.core, ...biography } } : details;
      } catch (error) {
        if (lostBlock(error)) throw error;
        return { ...details, core: { ...details.core, biographyUnavailable: true } };
      }
    });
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

    const load = async () => {
      const result = await snapshots.run((snapshot) => storyMetadataAt(snapshot, tokenId));
      options?.onFetched?.();
      return result;
    };
    return ttlMs > 0 ? queryCache.fetchQuery(key, load, ttlMs) : load();
  };

  const storyMetadataAt = async ({ call }: Snapshot, tokenId: string) => {
    const ret = await call("getStoryState", tokenId);
    const metadata: StoryMetadata = {
      totalRecords: safeIndex(ret.totalRecords),
      totalPayloadLength: safeIndex(ret.totalPayloadLength),
      isSealed: Boolean(ret.isSealed),
      lastUpdateTime: safeIndex(ret.lastUpdateTime),
      recordsHead: String(ret.recordsHead),
    };
    if (metadata.totalRecords > 0) {
      const initial = await call("getStoryRecordRef", tokenId, 0);
      if (initial.schemaId === STORY_BIOGRAPHY_SCHEMA_ID) {
        metadata.biographyPayloadLength = safeIndex(initial.blob.payloadLength);
      }
    }
    return metadata;
  };

  const hydrateStoryRecords = async (
    tokenId: string | number,
    offset: number,
    records: any[],
    snapshot: Snapshot,
  ): Promise<StoryRecord[]> => {
    if (records.length === 0) return [];
    const provider = contract.runner?.provider ?? contract.runner;
    const [network, archive] = await Promise.all([provider.getNetwork(), snapshot.call("ARCHIVE")]);
    return Promise.all(
      records.map(async (ref, position) => {
        const verified = await readStoryRecord({
          getCode: snapshot.getCode,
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
    return (await listStoryRecordsPage(tokenId, offset, limit)).records;
  };

  const listVersionEndorsements = async (
    personHash: string,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => {
    const out = await snapshots.page(
      "stats:" + personHash,
      offset,
      ({ call }) => call("listVersionEndorsements", personHash, offset, limit),
      cursor,
    );
    const latest = Array.from(out.latestTokenIds ?? out[2], String);
    const pins = out.pinnedTokenIds ?? out[7];
    return {
      versionIndices: Array.from(out[0], safeIndex),
      endorsementCounts: Array.from(out[1], (v: any) => chainUint(v)),
      latestTokenIds: latest.map(chainUint),
      displayTokenIds: latest.map((id, i) =>
        chainUint(resolveDisplayTokenId(id, String(pins?.[i] ?? 0))),
      ),
      tokenCounts: Array.from(out[6], (v: any) => chainUint(v)),
      totalVersions: chainUint(out[3]),
      hasMore: Boolean(out?.[4]),
      nextOffset: safeIndex(out[5]),
    };
  };

  const storyPageAt = async (
    snapshot: Snapshot,
    tokenId: string | number,
    offset: number,
    limit: number,
  ) => {
    const out = await snapshot.call("listStoryRecords", tokenId, offset, limit);
    return {
      records: await hydrateStoryRecords(tokenId, offset, Array.from(out.records), snapshot),
      totalRecords: safeIndex(out.totalRecords),
      hasMore: Boolean(out.hasMore),
      nextOffset: safeIndex(out.nextOffset),
    };
  };

  const listStoryRecordsPage: PersonReadGateway["listStoryRecordsPage"] = (
    tokenId,
    offset,
    limit,
  ) =>
    snapshots.page("story:" + tokenId, offset, (snapshot) =>
      storyPageAt(snapshot, tokenId, offset, limit),
    );

  const withStorySnapshot: PersonReadGateway["withStorySnapshot"] = (read, cursor) =>
    snapshots.run(
      (snapshot) =>
        read({
          getStoryMetadata: (tokenId) => storyMetadataAt(snapshot, tokenId),
          listStoryRecordsPage: (tokenId, offset, limit) =>
            storyPageAt(snapshot, tokenId, offset, limit),
        }),
      cursor,
    );

  // Accumulate inside the retry boundary. A reorg discards metadata and every page.
  const getCompleteStory: PersonReadGateway["getCompleteStory"] = (tokenId, pageSize, cancelled) =>
    withStorySnapshot(async (story) => {
      const metadata = await story.getStoryMetadata(tokenId);
      const records: StoryRecord[] = [];
      while (records.length < metadata.totalRecords) {
        if (cancelled?.()) throw new Error("Story read cancelled");
        const page = await story.listStoryRecordsPage(
          tokenId,
          records.length,
          Math.min(pageSize, 100),
        );
        if (
          page.totalRecords !== metadata.totalRecords ||
          !page.records.length ||
          page.nextOffset !== records.length + page.records.length ||
          page.nextOffset > metadata.totalRecords ||
          page.hasMore !== page.nextOffset < metadata.totalRecords
        )
          throw new Error("Inconsistent story page");
        records.push(...page.records);
      }
      return buildStoryDataResult(records, metadata, Date.now());
    });

  return {
    getVersionDetails,
    withStorySnapshot,
    getCompleteStory,
    getNFTDetails,
    listVersionTokens,
    getStoryMetadata,
    getStoryRecords,
    listVersionEndorsements,
    listVersionOptions,
    listPersonNfts,
    readNodes,
    listStoryRecordsPage,
  };
}
