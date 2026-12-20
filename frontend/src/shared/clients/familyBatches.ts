import {
  STORY_BIOGRAPHY_SCHEMA_ID,
  readStoryRecord,
  type StoryRecordRef,
  type StoryState,
} from "@deepfamily/protocol-core";
import type { StoryMetadata } from "../model/graph";
import { ZeroAddress } from "ethers";
import {
  parseNftProfile,
  parseVersionDetailsResult,
  type CoreInfoFields,
} from "../model/personDetailParsers";
import { canSplit, chainUint, readBatches, safeIndex, type Snapshot } from "./readSnapshot";

export const PROFILE_LIMIT = 50;
type Pair = { personHash: string; versionIndex: number };

export function pairKey(personHash: string, versionIndex: number) {
  return `${personHash.toLowerCase()}:${versionIndex}`;
}

export async function profilesAt(snapshot: Snapshot, ids: string[]) {
  const distinct = [...new Set(ids)];
  const profiles = await readBatches<string, CoreInfoFields>(
    distinct,
    PROFILE_LIMIT,
    async (batch) => Array.from(await snapshot.call("getNFTProfiles", batch), parseNftProfile),
  );
  return new Map(distinct.map((id, i) => [id, profiles[i]]));
}

export async function versionsAt(
  snapshot: Snapshot,
  pairs: Pair[],
  full: boolean,
) {
  const distinct = new Map(
    pairs.map((pair) => [pairKey(pair.personHash, pair.versionIndex), pair]),
  );
  // A graph requires all version reads to succeed. Account labels can fail independently.
  const rows = await readBatches(
    [...distinct.values()],
    200,
    async (batch) => {
      const result = await snapshot.call(
        full ? "getVersionDetailsBatch" : "getVersionSummaries",
        batch,
        snapshot.viewer,
      );
      const summaries = full ? result.summaries : result;
      if (full && result.records.length !== batch.length) throw new Error("Incomplete versions");
      return Array.from(summaries, (summary: any, i) => {
        if (!summary.exists) return null;
        const { latestTokenId, tokenCount, pinnedTokenId } = summary;
        return parseVersionDetailsResult({
          latestTokenId,
          tokenCount,
          pinnedTokenId,
          version: full ? result.records[i] : { endorsementCount: summary.endorsementCount },
        });
      });
    },
    { required: full },
  );
  return new Map([...distinct.keys()].map((key, i) => [key, rows[i]]));
}

export type StorySummary = { state: StoryState; initial?: StoryRecordRef };

export function parseStoryMetadata(state: StoryState, initial?: StoryRecordRef): StoryMetadata {
  const metadata: StoryMetadata = {
    totalRecords: safeIndex(state.totalRecords),
    totalPayloadLength: safeIndex(state.totalPayloadLength),
    isSealed: Boolean(state.isSealed),
    lastUpdateTime: safeIndex(state.lastUpdateTime),
    recordsHead: String(state.recordsHead),
  };
  if (metadata.totalRecords && initial?.schemaId === STORY_BIOGRAPHY_SCHEMA_ID) {
    metadata.biographyPayloadLength = safeIndex(initial.blob.payloadLength);
  }
  return metadata;
}

/** Decode only the initial biography. No archive address or record hash is needed for a preview. */
export function biographyAt(snapshot: Snapshot, tokenId: string, initial: StoryRecordRef) {
  return snapshot.memo("biography:" + tokenId, async () => {
    const { decoded } = await readStoryRecord({ recordRef: initial, getCode: snapshot.getCode });
    return decoded
      ? { nftPublicStory: decoded.content, nftPublicStoryTitle: decoded.title }
      : { biographyUnavailable: true };
  });
}

export async function storySummaryAt(snapshot: Snapshot, tokenId: string): Promise<StorySummary> {
  const rows: StorySummary[] = await snapshot.call("getStorySummaries", [tokenId]);
  if (rows.length !== 1) throw new Error("Incomplete story summary");
  return rows[0];
}

export type VersionToken = { tokenId: bigint; owner: string; cumulativeEndorsementCount: bigint };

type TokenRow = {
  tokenId: string;
  versionIndex: number;
  cumulativeEndorsementCount: bigint;
  core?: CoreInfoFields;
  profileUnavailable?: boolean;
};

// Preserve the absolute position of a failed read without inventing an NFT ID.
type MissingToken = { versionIndex: number; unavailableAt: number; tokenId?: never };
export type PersonNftRow = TokenRow | MissingToken;

type Range = { versionIndex: number; start: bigint; end: bigint };

/** Reuse the prefix sums on next/previous pages at this exact block. */
export async function personNftsAt(
  snapshot: Snapshot,
  hash: string,
  offset: number,
  limit: number,
) {
  const { ranges, totalCount } = await snapshot.memo("ranges:" + hash.toLowerCase(), async () => {
    const ranges: Range[] = [];
    let totalCount = 0n;
    let start = 0;
    for (;;) {
      // The prefix sums are public. Avoid touching the viewer's pin slots.
      const page = await snapshot.call("listVersionEndorsements", hash, start, 200, ZeroAddress);
      if (safeIndex(page.nextOffset) !== start + page.items.length)
        throw new Error("Incomplete counts");
      for (const row of page.items) {
        const size = BigInt(row.tokenCount);
        if (!size) continue;
        const end = totalCount + size;
        ranges.push({ versionIndex: safeIndex(row.versionIndex), start: totalCount, end });
        totalCount = end;
      }
      if (!page.hasMore) break;
      if (safeIndex(page.nextOffset) <= start) throw new Error("Non-advancing version page");
      start = safeIndex(page.nextOffset);
    }
    return { ranges, totalCount };
  });
  const requested = BigInt(safeIndex(offset));
  const start = requested > totalCount ? totalCount : requested;
  const end = start + BigInt(safeIndex(limit));
  const nextOffset = end < totalCount ? end : totalCount;
  const windows =
    start === nextOffset
      ? []
      : ranges.filter((range) => range.end > start && range.start < nextOffset);
  const pages = await Promise.all(
    windows.map(async (range): Promise<PersonNftRow[]> => {
      const first = start > range.start ? start : range.start;
      const size = safeIndex((nextOffset < range.end ? nextOffset : range.end) - first);
      const { versionIndex } = range;
      try {
        const page = await snapshot.call(
          "listVersionTokens",
          hash,
          versionIndex,
          safeIndex(first - range.start),
          size,
        );
        if (page.items.length !== size || BigInt(page.totalCount) !== range.end - range.start)
          throw new Error("Incomplete token range");
        return Array.from(page.items, (row: VersionToken) => ({
          tokenId: String(row.tokenId),
          versionIndex,
          cumulativeEndorsementCount: BigInt(row.cumulativeEndorsementCount),
        }));
      } catch (error) {
        if (!canSplit(error)) throw error;
        return Array.from({ length: size }, (_, i) => ({
          versionIndex,
          unavailableAt: safeIndex(first + BigInt(i)),
        }));
      }
    }),
  );
  const tokens = pages.flat();
  const profiles = await profilesAt(
    snapshot,
    tokens.flatMap((row) => (row.tokenId ? [row.tokenId] : [])),
  );
  const rows: PersonNftRow[] = tokens.map((row) => {
    if ("unavailableAt" in row) return row;
    const profile = profiles.get(row.tokenId)!;
    return "value" in profile
      ? { ...row, core: profile.value }
      : { ...row, profileUnavailable: true };
  });
  return {
    rows,
    totalCount: chainUint(totalCount),
    nextOffset: safeIndex(nextOffset),
    hasMore: limit > 0 && nextOffset < totalCount,
    truncated: false,
  };
}
