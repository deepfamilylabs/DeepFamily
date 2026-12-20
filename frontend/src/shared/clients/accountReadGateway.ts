import {
  canSplit,
  chainUint,
  createSnapshotReader,
  safeIndex,
  type ReadCursor,
  type Snapshot,
} from "./readSnapshot";
import { pairKey, PROFILE_LIMIT, profilesAt, versionsAt } from "./familyBatches";
import { endorsementTarget, mintState } from "../model/versionView";
import type { QueryCache } from "../cache/QueryCache";
import { getEventScanConfig } from "../config/env";

export type AccountVersionRow = {
  personHash: string;
  versionIndex: number;
  blockNumber: number;
  timestamp: number;
};

type UserEndorsement = {
  personHash: string;
  versionIndex: bigint;
  endorsementCount: bigint;
  latestTokenId: bigint;
  endorsedTokenId: bigint;
};

export type AccountEndorsementRow = {
  personHash: string;
  versionIndex: number;
  endorsementCount?: number | string;
  latestTokenId: string;
  isMinted: boolean;
  target: ReturnType<typeof endorsementTarget>;
};

export type AccountNftRow = {
  tokenId: number | string;
  personHash: string;
  versionIndex: number;
  nickname?: string;
  fullName?: string;
  hasAvatar?: boolean;
  profileUnavailable?: boolean;
};

export type AccountPage<T> = {
  anchor?: ReadCursor;
  rows: T[];
  totalCount: number | string;
  hasMore: boolean;
  nextOffset: number;
  /** True when the log scan stopped on its chunk budget rather than reaching fromBlock. */
  truncated: boolean;
};

export type MintedIdentity = {
  tokenId?: number | string;
  nickname?: string;
  fullName?: string;
  profileUnavailable?: boolean;
};

/** Key for a (personHash, versionIndex) pair. */
export const identityKey = pairKey;

export interface AccountReadGateway {
  /**
   * Names for (person, version) pairs that have been minted.
   *
   * A person hash alone is unreadable; a name only becomes public when the
   * version is minted, so resolve the mint first and then its core info.
   * Unminted pairs are simply absent from the result.
   */
  resolveMintedIdentities: (
    pairs: { personHash: string; versionIndex: number }[],
    cursor?: ReadCursor,
  ) => Promise<Record<string, MintedIdentity>>;
  listVersionsByCreator: (
    account: string,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => Promise<AccountPage<AccountVersionRow>>;
  listEndorsementsByAccount: (
    account: string,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => Promise<AccountPage<AccountEndorsementRow>>;
  listNftsByOwner: (
    account: string,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => Promise<AccountPage<AccountNftRow>>;
}

const SCAN_TTL_MS = 60_000;

function paginate<T>(rows: T[], offset: number, limit: number, truncated = false): AccountPage<T> {
  const start = Math.max(0, offset);
  const page = rows.slice(start, start + Math.max(0, limit));
  return {
    rows: page,
    totalCount: rows.length,
    hasMore: start + page.length < rows.length,
    nextOffset: start + page.length,
    truncated,
  };
}

/**
 * Walks `PersonVersionAdded` logs backwards from head in bounded chunks.
 *
 * `addedBy` is an indexed topic, so the node does the filtering; the chunking
 * exists purely because providers cap the block span of a single `eth_getLogs`.
 */
async function scanVersionsByCreator(
  contract: any,
  account: string,
  blockTag?: string,
): Promise<{ rows: AccountVersionRow[]; truncated: boolean }> {
  const { fromBlock, blockChunk, maxChunks, maxResults } = getEventScanConfig();
  const provider = contract?.runner?.provider ?? contract?.provider;
  if (!provider || typeof provider.getBlockNumber !== "function") {
    throw new Error("No provider available for log scan");
  }

  const latest = safeIndex(blockTag ?? (await provider.getBlockNumber()));
  const filter = contract.filters.PersonVersionAdded(null, null, account);

  const collected: AccountVersionRow[] = [];
  let toBlock = latest;
  let chunks = 0;
  let truncated = false;

  while (toBlock >= fromBlock) {
    if (chunks >= maxChunks) {
      truncated = true;
      break;
    }
    const start = Math.max(fromBlock, toBlock - blockChunk + 1);
    const logs = await contract.queryFilter(filter, start, toBlock);
    chunks += 1;

    // queryFilter returns ascending; we accumulate newest-first.
    for (let i = logs.length - 1; i >= 0; i -= 1) {
      const log = logs[i];
      const args = log?.args ?? {};
      collected.push({
        personHash: String(args.personHash ?? args[0] ?? ""),
        versionIndex: safeIndex(args.versionIndex ?? args[1]),
        blockNumber: safeIndex(log?.blockNumber),
        timestamp: safeIndex(args.timestamp ?? args[3]),
      });
      if (collected.length >= maxResults) return { rows: collected, truncated: true };
    }

    if (start <= fromBlock) break;
    toBlock = start - 1;
  }

  return { rows: collected, truncated };
}

async function ownedPage(snapshot: Snapshot, account: string, offset: number, limit: number) {
  const rows: AccountNftRow[] = [];
  let total: bigint | undefined;
  async function read(start: number, size: number): Promise<void> {
    let page;
    let recovered: Awaited<ReturnType<typeof profilesAt>> | undefined;
    try {
      page = await snapshot.call("listOwnedNFTs", account, start, size);
    } catch (error) {
      if (!size || !canSplit(error)) throw error;
      // Establish the whole ordered ownership window before isolating bad profiles.
      page = await snapshot.call("listOwnedRecords", account, start, size);
      recovered = await profilesAt(
        snapshot,
        Array.from(page.items, (item: any) => String(item.tokenId)),
      );
    }
    const count = BigInt(page.totalCount);
    const end = BigInt(start) + BigInt(size);
    const next = end < count ? end : count;
    const expected = start < next ? safeIndex(next - BigInt(start)) : 0;
    if (
      (total !== undefined && count !== total) ||
      page.items.length !== expected ||
      BigInt(page.nextOffset) !== next ||
      page.hasMore !== (size > 0 && next < count)
    ) {
      throw new Error("Inconsistent ownership page");
    }
    total = count;
    for (const item of page.items) {
      const fallback = recovered?.get(String(item.tokenId));
      const profile = fallback && "value" in fallback ? fallback.value : item;
      rows.push({
        tokenId: chainUint(item.tokenId),
        personHash: item.personHash,
        versionIndex: safeIndex(item.versionIndex),
        ...(fallback && "error" in fallback
          ? { profileUnavailable: true }
          : {
              fullName: profile.fullName || undefined,
              nickname: profile.nickname || undefined,
              hasAvatar: profile.hasAvatar,
            }),
      });
    }
  }

  const start = safeIndex(Math.max(0, offset));
  const size = safeIndex(Math.max(0, limit));
  do {
    await read(safeIndex(start + rows.length), Math.min(PROFILE_LIMIT, size - rows.length));
  } while (rows.length < size && start + rows.length < total!);
  const nextOffset = safeIndex(total! < start + rows.length ? total! : start + rows.length);
  return {
    rows,
    totalCount: chainUint(total!),
    nextOffset,
    hasMore: size > 0 && nextOffset < total!,
    truncated: false,
  };
}

export function createAccountReadGateway(
  contract: any,
  reader: any,
  queryCache: QueryCache,
  viewer?: string | null,
): AccountReadGateway {
  const snapshots = createSnapshotReader(reader, queryCache, viewer);

  const listVersionsByCreator: AccountReadGateway["listVersionsByCreator"] = (
    account,
    offset,
    limit,
    cursor,
  ) =>
    snapshots.page(
      "creator:" + account,
      offset,
      async ({ blockTag, memo, anchor }) => {
        const key = "account.versions:" + account.toLowerCase();
        const scan = () => scanVersionsByCreator(contract, account, blockTag);
        const data = blockTag
          ? await memo(key, scan)
          : await queryCache.fetchQuery(key, scan, SCAN_TTL_MS);
        return { ...paginate(data.rows, offset, limit, data.truncated), anchor };
      },
      cursor,
    );

  const listEndorsementsByAccount: AccountReadGateway["listEndorsementsByAccount"] = (
    account,
    offset,
    limit,
    cursor,
  ) =>
    snapshots.page(
      "endorsed:" + account,
      offset,
      async ({ call, anchor }) => {
        const out = await call("listUserEndorsements", account, offset, limit);
        return {
          anchor,
          rows: Array.from(out.items, (item: UserEndorsement) => ({
            personHash: item.personHash,
            versionIndex: safeIndex(item.versionIndex),
            endorsementCount: chainUint(item.endorsementCount),
            ...mintState(item.latestTokenId),
            target: endorsementTarget(item.endorsedTokenId),
          })),
          totalCount: chainUint(out.totalCount),
          hasMore: out.hasMore,
          nextOffset: safeIndex(out.nextOffset),
          truncated: false,
        };
      },
      cursor,
    );

  const listNftsByOwner: AccountReadGateway["listNftsByOwner"] = (account, offset, limit, cursor) =>
    snapshots.page(
      "owner:" + account,
      offset,
      (snapshot) => ownedPage(snapshot, account, offset, limit),
      cursor,
    );

  const resolveMintedIdentities: AccountReadGateway["resolveMintedIdentities"] = (pairs, cursor) =>
    snapshots.run(async (snapshot) => {
      const resolved: Record<string, MintedIdentity> = {};
      const versions = await versionsAt(snapshot, pairs, false);
      const selected = new Map<string, string>();
      for (const [key, version] of versions) {
        if ("error" in version) resolved[key] = { profileUnavailable: true };
        else if (version.value?.isMinted) selected.set(key, version.value.displayTokenId);
      }
      const profiles = await profilesAt(snapshot, [...selected.values()]);
      for (const [key, id] of selected) {
        const profile = profiles.get(id)!;
        const names =
          "value" in profile
            ? { fullName: profile.value.fullName, nickname: profile.value.nickname }
            : { profileUnavailable: true };
        resolved[key] = { tokenId: chainUint(id), ...names };
      }
      return resolved;
    }, cursor);

  return {
    listVersionsByCreator,
    listEndorsementsByAccount,
    listNftsByOwner,
    resolveMintedIdentities,
  };
}
