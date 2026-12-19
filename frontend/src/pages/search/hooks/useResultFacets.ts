import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccountGateway, usePersonGateway } from "../../../domains/person";
import type {
  AccountEndorsementRow,
  AccountNftRow,
  AccountPage,
  AccountVersionRow,
} from "../../../shared/clients/accountReadGateway";
import type { ReadCursor } from "../../../shared/clients/readSnapshot";
import type { PersonNftRow } from "../../../shared/clients/familyBatches";
import { getFriendlyErrorMessage } from "../../../shared/lib/errors";

export type AccountFacetState<T> = {
  anchor?: ReadCursor;
  restart?: () => void;
  data: T[];
  total: number | string;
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
  load:
    | ((
        account: string,
        offset: number,
        limit: number,
        cursor?: ReadCursor,
      ) => Promise<AccountPage<T>>)
    | null,
  toMessage: (error: unknown) => string,
): AccountFacet<T> {
  const [state, setState] = useState<AccountFacetState<T>>(emptyState<T>);
  const lastRef = useRef<{
    account: string;
    pageSize: number;
    offset: number;
    nextOffset: number;
    cursor: ReadCursor;
    load: typeof load;
  } | null>(null);

  const query = useCallback(
    async (account: string, pageSize: number, startOffset = 0, cursor: ReadCursor = {}, retry = false): Promise<void> => {
      const request = {
        account,
        pageSize,
        offset: startOffset,
        nextOffset: startOffset,
        cursor,
        load,
      };
      lastRef.current = request;
      setState((prev) => ({
        ...(startOffset === 0 ? emptyState<T>() : prev),
        loading: true,
        error: null,
        queried: true,
      }));
      try {
        if (!load) throw new Error("gateway unavailable");
        const page = await load(account, startOffset, pageSize, cursor);
        if (lastRef.current !== request) return;
        request.nextOffset = page.nextOffset;
        setState({
          anchor: page.anchor,
          restart: retry ? undefined : () => {
            if (lastRef.current === request) void query(account, pageSize, startOffset, {}, true);
          },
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

  useLayoutEffect(() => {
    const last = lastRef.current;
    if (!last || last.load === load) return;
    reset();
    void query(last.account, last.pageSize, last.offset);
  }, [load, query, reset]);

  const next = useCallback(async () => {
    if (!lastRef.current || !state.hasMore) return;
    const { account, pageSize, nextOffset } = lastRef.current;
    await query(account, pageSize, nextOffset, lastRef.current.cursor);
  }, [query, state.hasMore]);

  const prev = useCallback(async () => {
    if (!lastRef.current || state.offset === 0) return;
    const { account, pageSize } = lastRef.current;
    await query(account, pageSize, Math.max(0, state.offset - pageSize), lastRef.current.cursor);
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

export function usePersonNftFacet(): AccountFacet<PersonNftRow> {
  const { t } = useTranslation();
  const personGateway = usePersonGateway();

  const toMessage = useCallback(
    (error: unknown) => getFriendlyErrorMessage(error, t as any, t("search.queryFailed")),
    [t],
  );

  return useAccountFacet<PersonNftRow>(personGateway?.listPersonNfts ?? null, toMessage);
}
