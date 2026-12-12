import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccountGateway, usePersonGateway } from "../../../domains/person";
import type {
  AccountEndorsementRow,
  AccountNftRow,
  AccountPage,
  AccountVersionRow,
} from "../../../shared/clients/accountReadGateway";
import type { ParsedNftDetails, PersonReadGateway } from "../../../shared/clients/personReadGateway";
import { getFriendlyErrorMessage } from "../../../shared/lib/errors";
import { MAX_SEARCH_PAGE_SIZE } from "../model/searchPageModel";

export type AccountFacetState<T> = {
  data: T[];
  total: number;
  offset: number;
  loading: boolean;
  error: string | null;
  queried: boolean;
  hasMore: boolean;
  /** Log scan stopped on its record budget; the list may be incomplete. */
  truncated: boolean;
};

export type AccountFacet<T> = {
  state: AccountFacetState<T>;
  actions: {
    query: (account: string, pageSize: number, startOffset?: number) => Promise<void>;
    reset: () => void;
    next: () => Promise<void>;
    prev: () => Promise<void>;
  };
};

function emptyState<T>(): AccountFacetState<T> {
  return {
    data: [],
    total: 0,
    offset: 0,
    loading: false,
    error: null,
    queried: false,
    hasMore: false,
    truncated: false,
  };
}

/**
 * One facet driven by a single subject key (an account, or a person hash). Mirrors the shape of the person facets in
 * `useSearchPageController` so the unified page can treat them uniformly,
 * minus the per-section form those still carry.
 */
function useAccountFacet<T>(
  load: ((account: string, offset: number, limit: number) => Promise<AccountPage<T>>) | null,
  toMessage: (error: unknown) => string,
): AccountFacet<T> {
  const [state, setState] = useState<AccountFacetState<T>>(emptyState<T>);
  const lastRef = useRef<{ account: string; pageSize: number; nextOffset: number } | null>(null);

  const query = useCallback(
    async (account: string, pageSize: number, startOffset = 0) => {
      const request = { account, pageSize, nextOffset: startOffset };
      lastRef.current = request;
      setState((prev) => ({
        ...(startOffset === 0 ? emptyState<T>() : prev),
        loading: true,
        error: null,
        queried: true,
      }));
      try {
        if (!load) throw new Error("gateway unavailable");
        const page = await load(account, startOffset, pageSize);
        if (lastRef.current !== request) return;
        request.nextOffset = page.nextOffset;
        setState({
          data: page.rows,
          total: page.totalCount,
          offset: startOffset,
          loading: false,
          error: null,
          queried: true,
          hasMore: page.hasMore,
          truncated: page.truncated,
        });
      } catch (error) {
        if (lastRef.current !== request) return;
        setState((prev) => ({ ...prev, loading: false, error: toMessage(error) }));
      }
    },
    [load, toMessage],
  );

  const reset = useCallback(() => {
    lastRef.current = null;
    setState(emptyState<T>());
  }, []);

  const next = useCallback(async () => {
    if (!lastRef.current || !state.hasMore) return;
    const { account, pageSize, nextOffset } = lastRef.current;
    await query(account, pageSize, nextOffset);
  }, [query, state.hasMore]);

  const prev = useCallback(async () => {
    if (!lastRef.current || state.offset === 0) return;
    const { account, pageSize } = lastRef.current;
    await query(account, pageSize, Math.max(0, state.offset - pageSize));
  }, [query, state.offset]);

  return { state, actions: { query, reset, next, prev } };
}

export function useAccountFacets() {
  const { t } = useTranslation();
  const gateway = useAccountGateway();

  const toMessage = useCallback(
    (error: unknown) => getFriendlyErrorMessage(error, t as any, t("search.queryFailed")),
    [t],
  );

  const versions = useAccountFacet<AccountVersionRow>(
    gateway ? gateway.listVersionsByCreator : null,
    toMessage,
  );
  const endorsements = useAccountFacet<AccountEndorsementRow>(
    gateway ? gateway.listEndorsementsByAccount : null,
    toMessage,
  );
  const nfts = useAccountFacet<AccountNftRow>(gateway ? gateway.listNftsByOwner : null, toMessage);

  return { versions, endorsements, nfts };
}

export type AccountFacets = ReturnType<typeof useAccountFacets>;

export type PersonNftRow = {
  tokenId: number;
  versionIndex: number;
  cumulativeEndorsementCount: bigint;
  /** Full identity revealed at mint; absent when the details read fails. */
  core?: ParsedNftDetails["core"];
};

/** Locate a flat NFT page using version counts, then read only the intersecting token ranges. */
async function loadPersonNfts(
  gateway: PersonReadGateway,
  personHash: string,
  offset: number,
  limit: number,
): Promise<AccountPage<PersonNftRow>> {
  const ranges: { versionIndex: number; start: number; size: number }[] = [];
  let totalCount = 0;
  let versionOffset = 0;
  for (;;) {
    const page = await gateway.listVersionEndorsements(personHash, versionOffset, MAX_SEARCH_PAGE_SIZE);
    if (page.tokenCounts.length !== page.versionIndices.length) {
      throw new Error("Incomplete version token counts");
    }
    page.versionIndices.forEach((versionIndex, index) => {
      const versionEnd = totalCount + page.tokenCounts[index];
      const start = Math.max(offset, totalCount);
      const end = Math.min(offset + limit, versionEnd);
      if (start < end) ranges.push({ versionIndex, start: start - totalCount, size: end - start });
      totalCount = versionEnd;
    });
    if (!page.hasMore) break;
    if (page.nextOffset <= versionOffset) throw new Error("Invalid version page offset");
    versionOffset = page.nextOffset;
  }

  const pages = await Promise.all(
    ranges.map(async ({ versionIndex, start, size }) => {
      const page = await gateway.listVersionTokens(personHash, versionIndex, start, size);
      if (page.rows.length !== size) throw new Error("Incomplete version token page");
      return page.rows.map(({ tokenId, cumulativeEndorsementCount }) => ({
        tokenId: Number(tokenId),
        versionIndex,
        cumulativeEndorsementCount,
      }));
    }),
  );
  const rows = await Promise.all(
    pages.flat().map(async (row) => {
      try {
        const details = await gateway.getNFTDetails(String(row.tokenId));
        return { ...row, core: details?.core };
      } catch {
        // A failed biography read must not hide the token.
        return row;
      }
    }),
  );
  const nextOffset = offset + rows.length;
  return { rows, totalCount, hasMore: nextOffset < totalCount, nextOffset, truncated: false };
}

export function usePersonNftFacet(): AccountFacet<PersonNftRow> {
  const { t } = useTranslation();
  const personGateway = usePersonGateway();

  const toMessage = useCallback(
    (error: unknown) => getFriendlyErrorMessage(error, t as any, t("search.queryFailed")),
    [t],
  );

  const load = useCallback(
    async (personHash: string, offset: number, limit: number) => {
      if (!personGateway) throw new Error("gateway unavailable");
      return loadPersonNfts(personGateway, personHash, offset, limit);
    },
    [personGateway],
  );

  return useAccountFacet<PersonNftRow>(personGateway ? load : null, toMessage);
}
