import {
  createPersonReadGateway,
  type PersonReadGateway,
} from "../../../shared/clients/personReadGateway";
import {
  createSnapshotReader,
  lostBlock,
  chainUint,
  safeIndex,
  type ReadCursor,
  type Snapshot,
} from "../../../shared/clients/readSnapshot";
import { parseVersionStruct } from "../../../shared/model/personDetailParsers";
import {
  versionStatsPage,
  type PersonVersionRow,
  type VersionStats,
} from "../../../shared/model/versionView";
import { makeNodeId, type NodeId } from "../../../shared/model";
import { QueryCache } from "../../../shared/cache/QueryCache";
import {
  csKey,
  cuKey,
  trustedEndorsementVisibilityKey,
  trustedEndorsersKey,
  tvKey,
} from "../../../shared/cache/queryKeys";

export type CheckAbort = () => void;
export type CacheHook = () => void;

// DeepFamilyReader.MAX_QUERY_PAGE_SIZE applies to the account set as well as page limits.
const ENDORSER_BATCH_SIZE = 200;

export interface TotalVersionsOptions {
  ttlMs: number;
  onCacheHit?: CacheHook;
  onCacheMiss?: CacheHook;
  onFetched?: CacheHook;
}

export interface ListChildrenOptions {
  pageLimit: number;
  checkAbort?: CheckAbort;
}

export interface ListUnionOptions extends ListChildrenOptions {
  totalVersionsOptions: TotalVersionsOptions;
  onTotalVersions?: (totalVersions: number) => void;
}

export interface VersionEndorsement {
  versionIndex: number;
  endorsementCount: number | string;
  tokenId: string;
}

export interface TreeReadGateway {
  getTotalVersions: (personHash: string, options: TotalVersionsOptions) => Promise<number>;
  listVersionEndorsementsAll: (
    personHash: string,
    options: ListChildrenOptions,
  ) => Promise<VersionEndorsement[]>;
  listChildrenStrictAll: (
    parentHash: string,
    parentVersionIndex: number,
    options: ListChildrenOptions,
  ) => Promise<NodeId[]>;
  listChildrenUnionAll: (
    parentHash: string,
    options: ListUnionOptions,
  ) => Promise<{ childIds: NodeId[]; totalVersions: number }>;
  listPersonVersionsPage: (
    personHash: string,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => Promise<{
    anchor?: ReadCursor;
    versions: PersonVersionRow[];
    totalCount: number | string;
    hasMore: boolean;
    nextOffset: number;
  }>;
  listChildrenPage: (
    parentHash: string,
    parentVersionIndex: number,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => Promise<{
    anchor?: ReadCursor;
    childHashes: string[];
    childVersions: number[];
    totalChildren: number | string;
    hasMore: boolean;
    nextOffset: number;
  }>;
  listTrustedEndorsersPage: (
    personHash: string,
    versionIndex: number,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => Promise<{
    accounts: string[];
    totalCount: number | string;
    hasMore: boolean;
    nextOffset: number;
  }>;
  listTrustedEndorsersAll: (
    personHash: string,
    versionIndex: number,
    options: ListChildrenOptions & { ttlMs?: number },
  ) => Promise<string[]>;
  isVersionEndorsedByAny: (
    personHash: string,
    versionIndex: number,
    accounts: string[],
    options?: { ttlMs?: number },
  ) => Promise<boolean>;
}

export type TreeSnapshotApi = TreeReadGateway & PersonReadGateway & { anchor?: ReadCursor };

export function createTreeSnapshotReader(contract: any, cache: QueryCache, viewer?: string | null) {
  const snapshots = createSnapshotReader(contract, cache, viewer);
  return <T>(read: (api: TreeSnapshotApi) => Promise<T>) =>
    snapshots.run((snapshot) => {
      // Local TTL/inflight keys cannot outlive this attempt. The underlying
      // snapshot still coalesces calldata with other consumers at this hash.
      const session = new QueryCache();
      return read({
        anchor: snapshot.anchor,
        ...createTreeReadGateway(contract, session, viewer, snapshot),
        ...createPersonReadGateway(contract, session, viewer, snapshot),
      });
    });
}

export function createTreeReadGateway(
  contract: any,
  queryCache: QueryCache,
  viewer?: string | null,
  bound?: Snapshot,
): TreeReadGateway {
  const snapshots = createSnapshotReader(contract, queryCache, viewer, bound);
  const normalizeAccounts = (accounts: string[]) =>
    Array.from(
      new Set(
        accounts
          .map((account) =>
            String(account || "")
              .trim()
              .toLowerCase(),
          )
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b));

  const getTotalVersions = async (
    personHash: string,
    options: TotalVersionsOptions,
  ): Promise<number> => {
    const key = tvKey(personHash);
    // Fire cache hooks before delegating to fetchQuery
    const cached = queryCache.get<number>(key, options.ttlMs);
    if (Number.isFinite(cached)) {
      options.onCacheHit?.();
      return Number(cached);
    }
    options.onCacheMiss?.();

    return queryCache.fetchQuery(
      key,
      async () => {
        const out: any = await snapshots.run(({ call }) =>
          call("listPersonVersions", personHash, 0, 0),
        );
        const totalVersions = safeIndex(out?.totalVersions ?? out?.[1] ?? 0);
        options.onFetched?.();
        return totalVersions;
      },
      options.ttlMs,
    );
  };

  const listChildrenStrictAll = async (
    parentHash: string,
    parentVersionIndex: number,
    options: ListChildrenOptions,
  ): Promise<NodeId[]> => {
    const inflightKey = csKey(parentHash, parentVersionIndex);
    const inflight = queryCache.getInflight<NodeId[]>(inflightKey);
    if (inflight) return inflight;

    const p = snapshots.run(async ({ call }) => {
      const childIds: NodeId[] = [];
      const seen = new Set<string>();
      let offset = 0;

      while (true) {
        options.checkAbort?.();
        const resp = await call(
          "listChildren",
          parentHash,
          Number(parentVersionIndex),
          offset,
          options.pageLimit,
        );
        const hashes = resp[0] as string[];
        const versions = resp[1] as Array<number | bigint>;
        for (let i = 0; i < hashes.length; i++) {
          const id = makeNodeId(hashes[i], safeIndex(versions[i]));
          if (seen.has(id)) continue;
          seen.add(id);
          childIds.push(id);
        }
        const hasMore = Boolean(resp[3]);
        const nextOffset = safeIndex(resp[4]);
        if (!hasMore) break;
        if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset)
          throw new Error("Invalid next offset");
        offset = nextOffset;
      }

      childIds.sort((a, b) => a.localeCompare(b));
      return childIds;
    });

    queryCache.setInflight(inflightKey, p);
    try {
      return await p;
    } finally {
      queryCache.deleteInflight(inflightKey);
    }
  };

  const listChildrenUnionAll = async (
    parentHash: string,
    options: ListUnionOptions,
  ): Promise<{ childIds: NodeId[]; totalVersions: number }> => {
    const inflightKey = cuKey(parentHash);
    const inflight = queryCache.getInflight<{ childIds: NodeId[]; totalVersions: number }>(
      inflightKey,
    );
    if (inflight) return inflight;

    const p = snapshots.run(async ({ call }) => {
      const page = await call("listPersonVersions", parentHash, 0, 0);
      const totalVersions = safeIndex(page.totalVersions ?? page[1]);
      options.onTotalVersions?.(totalVersions);
      const childIds: NodeId[] = [];
      const seen = new Set<string>();

      for (let parentVer = 0; parentVer <= totalVersions; parentVer++) {
        let offset = 0;
        while (true) {
          options.checkAbort?.();
          const resp = await call("listChildren", parentHash, parentVer, offset, options.pageLimit);
          const hashes = resp[0] as string[];
          const versions = resp[1] as Array<number | bigint>;
          for (let i = 0; i < hashes.length; i++) {
            const id = makeNodeId(hashes[i], safeIndex(versions[i]));
            if (seen.has(id)) continue;
            seen.add(id);
            childIds.push(id);
          }
          const hasMore = Boolean(resp[3]);
          const nextOffset = safeIndex(resp[4]);
          if (!hasMore) break;
          if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset)
            throw new Error("Invalid next offset");
          offset = nextOffset;
        }
      }

      childIds.sort((a, b) => a.localeCompare(b));
      return { childIds, totalVersions };
    });

    queryCache.setInflight(inflightKey, p);
    try {
      return await p;
    } finally {
      queryCache.deleteInflight(inflightKey);
    }
  };

  const listPersonVersionsPage: TreeReadGateway["listPersonVersionsPage"] = (
    personHash,
    offset,
    limit,
    cursor,
  ) =>
    snapshots.page(
      "versions:" + personHash,
      offset,
      async ({ call, anchor }) => {
        const [records, total, hasMore, nextOffset] = await call(
          "listPersonVersions",
          personHash,
          offset,
          limit,
        );
        const parsed = Array.from(records, (record: any) => parseVersionStruct(record));
        let stats: VersionStats[] = [];
        if (records.length) {
          try {
            const response = await call(
              "listVersionEndorsements",
              personHash,
              offset,
              records.length,
            );
            const window = versionStatsPage(response);
            if (
              window.length !== records.length ||
              BigInt(response[3]) !== BigInt(total) ||
              window.some((row, i) => row.versionIndex !== safeIndex(parsed[i].versionIndex))
            )
              throw new Error("Version window mismatch");
            stats = window;
          } catch (error) {
            if (lostBlock(error)) throw error;
            // Preserve the verified version records without inferring mint state.
          }
        }
        const versions = Array.from(records, (record: any, i) => ({
          ...parsed[i],
          versionIndex: safeIndex(parsed[i].versionIndex),
          endorsementCount: chainUint(record.endorsementCount ?? record[6]),
          stats: stats[i],
        }));
        return {
          anchor,
          versions,
          totalCount: chainUint(total),
          hasMore,
          nextOffset: safeIndex(nextOffset),
        };
      },
      cursor,
    );

  // Lists every version of a person with its endorsement count + tokenId (paginated, deduped via
  // inflight). Feeds resolveBestVersion: an unversioned (v0) co-parent reference is resolved to the
  // highest-endorsed version so its name can be fetched.
  const listVersionEndorsementsAll = async (
    personHash: string,
    options: ListChildrenOptions,
  ): Promise<VersionEndorsement[]> => {
    const inflightKey = `ve:${personHash.toLowerCase()}:${viewer?.toLowerCase() ?? ""}`;
    const inflight = queryCache.getInflight<VersionEndorsement[]>(inflightKey);
    if (inflight) return inflight;

    const p = snapshots.run(async ({ call }) => {
      const out: VersionEndorsement[] = [];
      let offset = 0;
      while (true) {
        options.checkAbort?.();
        const resp = await call("listVersionEndorsements", personHash, offset, options.pageLimit);
        for (const { versionIndex, endorsementCount, displayTokenId } of versionStatsPage(resp)) {
          out.push({ versionIndex, endorsementCount, tokenId: displayTokenId });
        }
        const hasMore = Boolean(resp?.[4]);
        const nextOffset = Number(resp?.[5] || 0);
        if (!hasMore) break;
        if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset)
          throw new Error("Invalid next offset");
        offset = nextOffset;
      }
      return out;
    });

    queryCache.setInflight(inflightKey, p);
    try {
      return await p;
    } finally {
      queryCache.deleteInflight(inflightKey);
    }
  };

  const listChildrenPage = async (
    parentHash: string,
    parentVersionIndex: number,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => {
    const { out, anchor } = await snapshots.page(
      `children:${parentHash}:${parentVersionIndex}`,
      offset,
      async ({ call, anchor }) => ({
        out: await call("listChildren", parentHash, parentVersionIndex, offset, limit),
        anchor,
      }),
      cursor,
    );
    return {
      anchor,
      childHashes: Array.from(out?.[0] || []).map(String),
      childVersions: Array.from(out?.[1] || []).map(safeIndex),
      totalChildren: chainUint(out?.[2] || 0),
      hasMore: Boolean(out?.[3]),
      nextOffset: safeIndex(out?.[4] || 0),
    };
  };

  const listTrustedEndorsersPage = async (
    personHash: string,
    versionIndex: number,
    offset: number,
    limit: number,
    cursor?: ReadCursor,
  ) => {
    const out = await snapshots.page(
      `trusted:${personHash}:${versionIndex}`,
      offset,
      ({ call }) => call("listTrustedEndorsers", personHash, versionIndex, offset, limit),
      cursor,
    );
    return {
      accounts: Array.from(out?.[0] || []).map(String),
      totalCount: chainUint(out?.[1] || 0),
      hasMore: Boolean(out?.[2]),
      nextOffset: safeIndex(out?.[3] || 0),
    };
  };

  const listTrustedEndorsersAll = async (
    personHash: string,
    versionIndex: number,
    options: ListChildrenOptions & { ttlMs?: number },
  ): Promise<string[]> => {
    const key = trustedEndorsersKey(personHash, versionIndex);
    const ttlMs = options.ttlMs ?? 0;

    return queryCache.fetchQuery(
      key,
      () =>
        snapshots.run(async ({ call }) => {
          const accounts: string[] = [];
          const seen = new Set<string>();
          let offset = 0;

          while (true) {
            options.checkAbort?.();
            const out = await call(
              "listTrustedEndorsers",
              personHash,
              Number(versionIndex),
              offset,
              options.pageLimit,
            );
            const pageAccounts = Array.from(out?.[0] || []).map((account) =>
              String(account).toLowerCase(),
            );
            for (const account of pageAccounts) {
              if (seen.has(account)) continue;
              seen.add(account);
              accounts.push(account);
            }
            const hasMore = Boolean(out?.[2]);
            const nextOffset = safeIndex(out?.[3] || 0);
            if (!hasMore) break;
            if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset)
              throw new Error("Invalid next offset");
            offset = nextOffset;
          }

          return accounts;
        }),
      ttlMs,
    );
  };

  const isVersionEndorsedByAny = async (
    personHash: string,
    versionIndex: number,
    accounts: string[],
    options: { ttlMs?: number } = {},
  ): Promise<boolean> => {
    const normalizedAccounts = normalizeAccounts(accounts);
    if (normalizedAccounts.length === 0) return false;

    const key = trustedEndorsementVisibilityKey(personHash, versionIndex, normalizedAccounts);
    return queryCache.fetchQuery(
      key,
      () =>
        snapshots.run(async ({ call }) => {
          for (let start = 0; start < normalizedAccounts.length; start += ENDORSER_BATCH_SIZE) {
            const batch = normalizedAccounts.slice(start, start + ENDORSER_BATCH_SIZE);
            if (await call("isVersionEndorsedByAny", personHash, Number(versionIndex), batch))
              return true;
          }
          return false;
        }),
      options.ttlMs ?? 0,
    );
  };

  return {
    getTotalVersions,
    listVersionEndorsementsAll,
    listChildrenStrictAll,
    listChildrenUnionAll,
    listPersonVersionsPage,
    listChildrenPage,
    listTrustedEndorsersPage,
    listTrustedEndorsersAll,
    isVersionEndorsedByAny,
  };
}
