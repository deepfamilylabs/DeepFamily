import {
  lostBlock,
  createSnapshotReader,
  chainUint,
  safeIndex,
  type Snapshot,
  type ReadCursor,
} from "./readSnapshot";
import {
  pairKey,
  profilesAt,
  versionsAt,
  personNftsAt,
  biographyAt,
  parseStoryMetadata,
  storySummaryAt,
} from "./familyBatches";
import type { StoryPreview } from "./storyPreviews";
import type { NodeEnrichmentApi } from "../model/nodeEnrichment";
import { mintState, versionStatsPage, type VersionStats } from "../model/versionView";
import type { PersonVersionLookup } from "../model/personVersionTypes";
import { QueryCache } from "../cache/QueryCache";
import { nftKey, storyKey, vdKey } from "../cache/queryKeys";
import {
  parseVersionDetailsResult,
  parseNftDetailsResult,
  type ParsedVersionDetails,
  type ParsedNftDetails,
  type DetailQueryOptions,
} from "../model/personDetailParsers";
import type { NodeData, StoryRecord, StoryMetadata } from "../model";
import { buildNodeFromNftDetails } from "../model/tokenNode";
import { buildVersionDetailsPatch } from "../model/nodeEnrichment";
import { makeNodeId } from "../model/graph";
import { buildStoryDataResult, type StoryDataResult } from "../model/storyData";
import { ethers } from "ethers";
import {
  readStoryRecord,
  computeStoryRecordHash,
  STORY_BIOGRAPHY_SCHEMA_ID,
} from "@deepfamily/protocol-core";

export type { ParsedVersionDetails, ParsedNftDetails, DetailQueryOptions };

export interface VersionTokenRow {
  hasAvatar?: boolean;
  profileUnavailable?: boolean;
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

export type TokenDetail = {
  node: NodeData;
  story?: StoryDataResult;
  warning?: unknown;
};

export interface PersonReadGateway extends NodeEnrichmentApi {
  getStoryPreviews: (
    tokenIds: string[],
    biographies: ReadonlySet<string>,
    cancelled?: () => boolean,
    anchor?: ReadCursor,
  ) => Promise<Map<string, StoryPreview>>;
  getTokenDetail: (tokenId: string, cancelled?: () => boolean) => Promise<TokenDetail>;
  getNodeDetail: (
    hash: string,
    versionIndex: number,
    cancelled?: () => boolean,
  ) => Promise<TokenDetail>;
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
      story: Pick<PersonReadGateway, "getStoryMetadata" | "listStoryRecordsPage" | "getNFTDetails">,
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
    rows: VersionStats[];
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
        if ("error" in result) throw result.error;
        const version = result.value;
        if (!version) return {};
        const id = version.isMinted ? version.displayTokenId : undefined;
        return { version, id: id && needsProfile(target, id) ? id : undefined };
      });
      const profiles = await profilesAt(
        snapshot,
        selected.flatMap(({ id }) => (id ? [id] : [])),
      );
      return selected.map(({ version, id }) => {
        if (!id) return { version };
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
      for (;;) {
        const out = await call("listVersionOptions", hash, offset, 100);
        const total = chainUint(out.totalVersions);
        const next = safeIndex(out.nextOffset);
        if (
          (offset > 0 && total !== totalVersions) ||
          next !== offset + out.items.length ||
          BigInt(next) > BigInt(total) ||
          out.hasMore !== BigInt(next) < BigInt(total) ||
          (out.hasMore && next <= offset)
        )
          throw new Error("Inconsistent version page");
        totalVersions = total;
        for (const row of out.items) {
          versions.push({
            versionIndex: safeIndex(row.versionIndex),
            endorsementCount: chainUint(row.endorsementCount),
            ...mintState(row.latestTokenId),
            addedBy: row.addedBy,
            timestamp: safeIndex(row.timestamp),
          });
        }
        if (!out.hasMore) break;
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
    return snapshots.page(
      `tokens:${personHash}:${versionIndex}`,
      offset,
      async (snapshot) => {
        const [tokenIds, owners, counts, totalCount, hasMore, nextOffset] = await snapshot.call(
          "listVersionTokens",
          personHash,
          versionIndex,
          offset,
          limit,
        );
        const ids = Array.from(tokenIds, String);
        if (ids.length !== owners.length || ids.length !== counts.length)
          throw new Error("Incomplete token page");
        const profiles = await profilesAt(snapshot, ids);
        return {
          rows: ids.map((tokenId, index) => {
            const profile = profiles.get(tokenId)!;
            return {
              tokenId,
              owner: String(owners[index]),
              cumulativeEndorsementCount: BigInt(counts[index]),
              ...("value" in profile
                ? { hasAvatar: profile.value.hasAvatar === true }
                : { profileUnavailable: true }),
            };
          }),
          totalCount: chainUint(totalCount),
          hasMore,
          nextOffset: safeIndex(nextOffset),
        };
      },
      cursor,
    );
  };
  function readDetail<T>(
    snapshot: Snapshot,
    key: string,
    options: DetailQueryOptions | undefined,
    load: () => Promise<T>,
  ) {
    const fetch = async () => {
      const result = await load();
      options?.onFetched?.();
      return result;
    };
    // RPC reads must select the block first, even on a TTL hit.
    if (snapshot.anchor) return snapshot.memo(key, fetch);
    const ttl = options?.ttlMs ?? 0;
    if (ttl <= 0) return fetch();
    if (queryCache.get<T>(key, ttl)) options?.onCacheHit?.();
    else options?.onCacheMiss?.();
    return queryCache.fetchQuery(key, fetch, ttl);
  }

  const versionAt = (
    snapshot: Snapshot,
    hash: string,
    index: number,
    options?: DetailQueryOptions,
  ) =>
    readDetail(snapshot, vdKey(hash, index, viewer), options, async () =>
      parseVersionDetailsResult(await snapshot.call("getVersionDetails", hash, index)),
    );

  const getVersionDetails: PersonReadGateway["getVersionDetails"] = (hash, index, options) =>
    snapshots.run((snapshot) => versionAt(snapshot, hash, index, options));

  const nftAt = (snapshot: Snapshot, tokenId: string, options?: DetailQueryOptions) =>
    readDetail(snapshot, nftKey(tokenId), options, async () =>
      parseNftDetailsResult(await snapshot.call("getNFTDetails", tokenId)),
    );

  const nftWithBiographyAt = async (
    snapshot: Snapshot,
    tokenId: string,
    options?: DetailQueryOptions,
  ): Promise<ParsedNftDetails> => {
    const details = await nftAt(snapshot, tokenId, options);
    try {
      const biography = await readDetail(
        snapshot,
        nftKey(tokenId) + ":biography",
        { ttlMs: options?.ttlMs },
        async () => {
          const { state, initial } = await storySummaryAt(snapshot, tokenId);
          if (!state.totalRecords || initial?.schemaId !== STORY_BIOGRAPHY_SCHEMA_ID) return null;
          return biographyAt(snapshot, tokenId, initial);
        },
      );
      return biography ? { ...details, core: { ...details.core, ...biography } } : details;
    } catch (error) {
      if (lostBlock(error)) throw error;
      return { ...details, core: { ...details.core, biographyUnavailable: true } };
    }
  };

  const getNFTDetails: PersonReadGateway["getNFTDetails"] = (tokenId, options) =>
    snapshots.run((snapshot) => nftWithBiographyAt(snapshot, tokenId, options));

  const getStoryMetadata: PersonReadGateway["getStoryMetadata"] = (tokenId, options) =>
    snapshots.run((snapshot) =>
      readDetail(snapshot, storyKey(tokenId) + ":meta", options, () =>
        storyMetadataAt(snapshot, tokenId),
      ),
    );

  const storyMetadataAt = async (snapshot: Snapshot, tokenId: string) => {
    const { state, initial } = await storySummaryAt(snapshot, tokenId);
    return parseStoryMetadata(state, initial);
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
    return {
      rows: versionStatsPage(out),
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
          getNFTDetails: (tokenId, options) => nftWithBiographyAt(snapshot, tokenId, options),
          getStoryMetadata: (tokenId) => storyMetadataAt(snapshot, tokenId),
          listStoryRecordsPage: (tokenId, offset, limit) =>
            storyPageAt(snapshot, tokenId, offset, limit),
        }),
      cursor,
    );

  // Accumulate inside the retry boundary. A reorg discards metadata and every page.
  const completeStoryAt = async (
    snapshot: Snapshot,
    tokenId: string,
    pageSize: number,
    cancelled?: () => boolean,
  ) => {
    const { state, initial } = await storySummaryAt(snapshot, tokenId);
    const metadata = parseStoryMetadata(state, initial);
    const records: StoryRecord[] = [];
    if (metadata.totalRecords) {
      if (cancelled?.()) throw new Error("Story read cancelled");
      if (!initial) throw new Error("Incomplete story summary");
      records.push(...(await hydrateStoryRecords(tokenId, 0, [initial], snapshot)));
    }
    while (records.length < metadata.totalRecords) {
      if (cancelled?.()) throw new Error("Story read cancelled");
      const page = await storyPageAt(snapshot, tokenId, records.length, Math.min(pageSize, 100));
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
  };

  const getCompleteStory: PersonReadGateway["getCompleteStory"] = (tokenId, pageSize, cancelled) =>
    snapshots.run((snapshot) => completeStoryAt(snapshot, tokenId, pageSize, cancelled));

  // Optional fields can fail independently. A lost block invalidates the entire detail.
  async function optional<T>(read: Promise<T>) {
    try {
      return { value: await read };
    } catch (error) {
      if (lostBlock(error)) throw error;
      return { error };
    }
  }

  const tokenDetailAt = async (
    snapshot: Snapshot,
    tokenId: string,
    cancelled?: () => boolean,
  ): Promise<TokenDetail> => {
    const [parsed, owner, archive] = await Promise.all([
      nftAt(snapshot, tokenId),
      optional<string>(snapshot.ownerOf(tokenId)),
      optional(completeStoryAt(snapshot, tokenId, 50, cancelled)),
    ]);
    const story = archive.value;
    const initial = story?.records[0];
    const biography =
      initial?.schemaId === STORY_BIOGRAPHY_SCHEMA_ID && !initial.unsupportedSchema
        ? initial
        : undefined;
    const node = {
      ...buildNodeFromNftDetails(tokenId, parsed),
      owner: owner.value,
      storyMetadata: story?.metadata,
      storyRecords: story?.records,
      storyFetchedAt: story?.fetchedAt,
      nftPublicStory: biography?.content,
      nftPublicStoryTitle: biography?.title,
    };
    return { node, story, warning: archive.error ?? owner.error };
  };

  const getTokenDetail: PersonReadGateway["getTokenDetail"] = (tokenId, cancelled) =>
    snapshots.run((snapshot) => tokenDetailAt(snapshot, tokenId, cancelled));

  const getNodeDetail: PersonReadGateway["getNodeDetail"] = (hash, index, cancelled) => {
    const requestedAt = Date.now();
    return snapshots.run(async (snapshot) => {
      const parsed = await versionAt(snapshot, hash, index);
      const id = makeNodeId(hash, index);
      const version = {
        id,
        personHash: hash,
        versionIndex: index,
        ...buildVersionDetailsPatch({
          id,
          parsed,
          original: { h: hash, v: index },
          versionDetailsFetchedAt: requestedAt,
        }),
      };
      if (!parsed.isMinted || cancelled?.()) return { node: version };
      const detail = await optional(tokenDetailAt(snapshot, parsed.displayTokenId, cancelled));
      if (!detail.value)
        return { node: { ...version, profileUnavailable: true }, warning: detail.error };
      const { node } = detail.value;
      if (node.personHash.toLowerCase() !== hash.toLowerCase() || node.versionIndex !== index)
        throw new Error("NFT does not belong to this version");
      return { ...detail.value, node: { ...node, ...version } };
    });
  };

  return {
    getStoryPreviews: async (ids, biographies, cancelled, anchor) => {
      const { storyPreviewsAt } = await import("./storyPreviews");
      return snapshots.run(
        (snapshot) => storyPreviewsAt(snapshot, ids, biographies, cancelled),
        anchor,
      );
    },
    getTokenDetail,
    getNodeDetail,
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
