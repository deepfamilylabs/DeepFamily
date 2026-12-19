import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAccountGateway, usePersonGateway } from "../../../domains/person";
import { identityKey, type MintedIdentity } from "../../../shared/clients/accountReadGateway";
import { lostBlock } from "../../../shared/clients/readSnapshot";
import type { ParsedNftDetails } from "../../../shared/clients/personReadGateway";
import { MAX_SEARCH_PAGE_SIZE } from "../model/searchPageModel";
import {
  detectSearchSubject,
  getDefaultFacet,
  getFacetDescriptor,
  getFacetsForSubject,
  isFacetRunnable,
  pushRecentQuery,
  readRecentQueries,
  toResolvedSubject,
  type ResolvedSearchSubject,
  type SearchFacetKey,
} from "../model/searchSubject";
import { useAccountFacets, usePersonNftFacet } from "./useResultFacets";
import { useSearchPageController, type SearchPageController } from "./useSearchPageController";

type RunContext = {
  subject: ResolvedSearchSubject;
  versionIndex?: number;
  tokenId?: number | string;
  pageSize: number;
};

/**
 * Unified search: one query box resolves a subject, facets hang off it.
 *
 * This wraps `useSearchPageController` rather than replacing it — all query,
 * pagination, validation and error handling still lives there. What is added
 * here is the subject/scope layer that removes the per-section forms.
 */
export function useUnifiedSearch() {
  const search = useSearchPageController();
  const accountFacets = useAccountFacets();
  const personNfts = usePersonNftFacet();
  const personGateway = usePersonGateway();
  const accountGateway = useAccountGateway();

  const [queryInput, setQueryInput] = useState("");
  const [submitted, setSubmitted] = useState<ResolvedSearchSubject | null>(null);
  const [activeFacet, setActiveFacet] = useState<SearchFacetKey>("versions");
  const [versionIndex, setVersionIndexState] = useState<number | undefined>(undefined);
  const [tokenChoice, setTokenChoice] = useState<{ id?: number | string; fromVersion?: boolean }>({});
  const tokenId = tokenChoice.id;
  const [pageSize, setPageSize] = useState<number>(MAX_SEARCH_PAGE_SIZE);
  const [recent, setRecent] = useState<string[]>([]);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [nftIdentity, setNftIdentity] = useState<ParsedNftDetails | null>(null);
  const [versionStats, setVersionStats] = useState<
    Record<number, { tokenId: number | string; endorsementCount: number | string }>
  >({});
  const [rowIdentities, setRowIdentities] = useState<Record<string, MintedIdentity>>({});

  useEffect(() => {
    setRecent(readRecentQueries());
  }, []);

  const subject = useMemo(() => detectSearchSubject(queryInput), [queryInput]);
  const canSubmit = toResolvedSubject(subject) !== null;

  /**
   * Issue one facet query. The underlying react-hook-form is written first so
   * that the controller's own next/prev (which read the form) keep working.
   */
  /** Version -> token id, for the token scope picker and the row chips. */
  const tokenOptions = useMemo(() => {
    const fromStats = Object.entries(versionStats)
      .filter(([, value]) => BigInt(value.tokenId) > 0n)
      .map(([versionIndex, value]) => ({
        versionIndex: Number(versionIndex),
        tokenId: value.tokenId,
      }));
    if (fromStats.length > 0) return fromStats;

    const stats = search.endorsement.state.data;
    const pairs: { versionIndex: number; tokenId: number | string }[] = [];
    (stats.displayTokenIds ?? []).forEach((raw, index) => {
      const id = raw;
      if (BigInt(id) > 0n) {
        pairs.push({ versionIndex: Number(stats.versionIndices?.[index] ?? 0), tokenId: id });
      }
    });
    return pairs;
  }, [search.endorsement.state.data, versionStats]);

  /** Use the viewer's display choice only when no explicit token was selected. */
  const tokenForVersion = useCallback(
    (index: number | undefined) =>
      index === undefined
        ? undefined
        : tokenOptions.find((option) => option.versionIndex === index)?.tokenId,
    [tokenOptions],
  );

  const runFacet = useCallback(
    async (key: SearchFacetKey, ctx: RunContext) => {
      const { subject: target, pageSize: size } = ctx;

      if (key === "versions" && target.kind === "personHash") {
        search.versions.form.setValue("personHash", target.personHash);
        search.versions.form.setValue("pageSize", size);
        await search.versions.actions.query({ personHash: target.personHash, pageSize: size }, 0);
        return;
      }
      if (key === "endorsement" && target.kind === "personHash") {
        search.endorsement.form.setValue("personHash", target.personHash);
        search.endorsement.form.setValue("pageSize", size);
        await search.endorsement.actions.query(
          { personHash: target.personHash, pageSize: size },
          0,
        );
        return;
      }
      if (key === "trustedEndorsers" && target.kind === "personHash") {
        if (ctx.versionIndex === undefined || ctx.versionIndex < 1) return;
        search.trustedEndorsers.form.setValue("personHash", target.personHash);
        search.trustedEndorsers.form.setValue("versionIndex", ctx.versionIndex);
        search.trustedEndorsers.form.setValue("pageSize", size);
        await search.trustedEndorsers.actions.query(
          { personHash: target.personHash, versionIndex: ctx.versionIndex, pageSize: size },
          0,
        );
        return;
      }
      if (key === "children" && target.kind === "personHash") {
        if (ctx.versionIndex === undefined || ctx.versionIndex < 0) return;
        search.children.form.setValue("parentHash", target.personHash);
        search.children.form.setValue("parentVersionIndex", ctx.versionIndex);
        search.children.form.setValue("pageSize", size);
        await search.children.actions.query(
          {
            parentHash: target.personHash,
            parentVersionIndex: ctx.versionIndex,
            pageSize: size,
          },
          0,
        );
        return;
      }
      if (key === "storyRecords") {
        const id = ctx.tokenId;
        if (id === undefined || !/^[1-9]\d*$/.test(String(id))) return;
        search.storyRecords.form.setValue("tokenId", id);
        search.storyRecords.form.setValue("pageSize", size);
        await search.storyRecords.actions.query({ tokenId: id, pageSize: size }, 0);
        return;
      }
      if (key === "personNfts" && target.kind === "personHash") {
        await personNfts.actions.query(target.personHash, size, 0);
        return;
      }
      if (target.kind === "address") {
        if (key === "accountVersions") {
          await accountFacets.versions.actions.query(target.address, size, 0);
          return;
        }
        if (key === "accountEndorsements") {
          await accountFacets.endorsements.actions.query(target.address, size, 0);
          return;
        }
        if (key === "accountNfts") {
          await accountFacets.nfts.actions.query(target.address, size, 0);
        }
      }
    },
    [accountFacets, personNfts, search],
  );

  const viewer = useRef(personGateway);
  useLayoutEffect(() => {
    if (viewer.current !== personGateway) {
      viewer.current = personGateway;
      setVersionStats({});
      setRowIdentities({});
      // A manual choice or a direct token query stays on that exact NFT.
      if (tokenChoice.fromVersion) {
        setTokenChoice({ fromVersion: true });
        search.storyRecords.actions.reset();
      }
      return;
    }
    if (!tokenChoice.fromVersion || tokenId !== undefined || submitted?.kind !== "personHash") return;
    if (activeFacet !== "storyRecords") return;
    const id = tokenForVersion(versionIndex);
    if (id === undefined) return;
    setTokenChoice({ id, fromVersion: true });
    void runFacet(activeFacet, { subject: submitted, versionIndex, tokenId: id, pageSize });
  }, [personGateway, tokenChoice, tokenId, submitted, activeFacet, versionIndex, tokenForVersion, pageSize, runFacet, search]);

  const resetFacets = useCallback(() => {
    search.versions.actions.reset();
    search.endorsement.actions.reset();
    search.trustedEndorsers.actions.reset();
    search.children.actions.reset();
    search.storyRecords.actions.reset();
    accountFacets.versions.actions.reset();
    accountFacets.endorsements.actions.reset();
    accountFacets.nfts.actions.reset();
    personNfts.actions.reset();
  }, [accountFacets, personNfts, search]);

  const submit = useCallback(async () => {
    const resolved = toResolvedSubject(subject);
    if (!resolved) return;

    resetFacets();
    setSubmitted(resolved);
    setRecent((entries) => pushRecentQuery(entries, queryInput.trim()));

    const nextVersion = undefined;
    const nextToken = resolved.kind === "tokenId" ? resolved.tokenId : undefined;
    setVersionIndexState(nextVersion);
    setTokenChoice({ id: nextToken });

    const facet = getDefaultFacet(resolved);
    setActiveFacet(facet);
    await runFacet(facet, {
      subject: resolved,
      versionIndex: nextVersion,
      tokenId: nextToken,
      pageSize,
    });
  }, [pageSize, queryInput, resetFacets, runFacet, subject]);

  const selectFacet = useCallback(
    async (key: SearchFacetKey) => {
      setActiveFacet(key);
      if (!submitted) return;
      const descriptor = getFacetDescriptor(key);

      let effectiveVersion = versionIndex;
      let effectiveToken = tokenId;

      // Keep an explicitly chosen older NFT when returning to its story.
      if (descriptor.scope === "token" && submitted.kind === "personHash" && effectiveToken === undefined) {
        effectiveToken = tokenForVersion(effectiveVersion);
        if (effectiveToken === undefined && tokenOptions.length > 0) {
          effectiveVersion = tokenOptions[0].versionIndex;
          effectiveToken = tokenOptions[0].tokenId;
          setVersionIndexState(effectiveVersion);
        }
        setTokenChoice({ id: effectiveToken, fromVersion: true });
      }

      if (!isFacetRunnable(descriptor, submitted, effectiveVersion, effectiveToken)) return;
      await runFacet(key, {
        subject: submitted,
        versionIndex: effectiveVersion,
        tokenId: effectiveToken,
        pageSize,
      });
    },
    [pageSize, runFacet, submitted, tokenForVersion, tokenId, tokenOptions, versionIndex],
  );

  const setVersionIndex = useCallback(
    async (next: number | undefined) => {
      setVersionIndexState(next);
      if (!submitted) return;
      const descriptor = getFacetDescriptor(activeFacet);

      // Changing the version resets an explicit NFT choice.
      if (descriptor.scope === "token") {
        const nextToken = tokenForVersion(next);
        setTokenChoice({ id: nextToken, fromVersion: true });
        if (!isFacetRunnable(descriptor, submitted, next, nextToken)) return;
        await runFacet(activeFacet, {
          subject: submitted,
          versionIndex: next,
          tokenId: nextToken,
          pageSize,
        });
        return;
      }

      if (submitted.kind === "personHash") setTokenChoice({});
      if (descriptor.scope !== "personVersion") return;
      if (!isFacetRunnable(descriptor, submitted, next, tokenId)) return;
      await runFacet(activeFacet, { subject: submitted, versionIndex: next, tokenId, pageSize });
    },
    [activeFacet, pageSize, runFacet, submitted, tokenForVersion, tokenId],
  );

  const setTokenId = useCallback(
    async (next: number | string | undefined) => {
      setTokenChoice({ id: next });
      if (!submitted) return;
      const descriptor = getFacetDescriptor(activeFacet);
      if (descriptor.scope !== "token") return;
      if (!isFacetRunnable(descriptor, submitted, versionIndex, next)) return;
      await runFacet(activeFacet, { subject: submitted, versionIndex, tokenId: next, pageSize });
    },
    [activeFacet, pageSize, runFacet, submitted, versionIndex],
  );

  /** Jump straight from a version row into a version-scoped facet. */
  const focusVersion = useCallback(
    async (nextVersionIndex: number, key: SearchFacetKey) => {
      if (!submitted) return;
      setVersionIndexState(nextVersionIndex);
      setTokenChoice({});
      setActiveFacet(key);
      const descriptor = getFacetDescriptor(key);
      if (!isFacetRunnable(descriptor, submitted, nextVersionIndex, tokenId)) return;
      await runFacet(key, {
        subject: submitted,
        versionIndex: nextVersionIndex,
        tokenId,
        pageSize,
      });
    },
    [pageSize, runFacet, submitted, tokenId],
  );

  /** Jump from a minted version into a token-scoped facet. */
  const focusToken = useCallback(
    async (nextTokenId: number | string, key: SearchFacetKey, nextVersionIndex: number) => {
      if (!submitted) return;
      setVersionIndexState(nextVersionIndex);
      setTokenChoice({ id: nextTokenId });
      setActiveFacet(key);
      await runFacet(key, {
        subject: submitted,
        versionIndex: nextVersionIndex,
        tokenId: nextTokenId,
        pageSize,
      });
    },
    [pageSize, runFacet, submitted],
  );

  /** Continue searching from a result row (a child hash, a parent hash, ...). */
  const searchFor = useCallback(
    async (raw: string) => {
      const nextSubject = detectSearchSubject(raw);
      const resolved = toResolvedSubject(nextSubject);
      if (!resolved) return;
      setQueryInput(raw);
      resetFacets();
      setSubmitted(resolved);
      setRecent((entries) => pushRecentQuery(entries, raw.trim()));
      const nextToken = resolved.kind === "tokenId" ? resolved.tokenId : undefined;
      setVersionIndexState(undefined);
      setTokenChoice({ id: nextToken });
      const facet = getDefaultFacet(resolved);
      setActiveFacet(facet);
      await runFacet(facet, {
        subject: resolved,
        versionIndex: undefined,
        tokenId: nextToken,
        pageSize,
      });
    },
    [pageSize, resetFacets, runFacet],
  );

  const clear = useCallback(() => {
    setQueryInput("");
    setSubmitted(null);
    setVersionIndexState(undefined);
    setTokenChoice({});
    setActiveFacet("versions");
    resetFacets();
  }, [resetFacets]);

  const changePageSize = useCallback(
    async (next: number) => {
      setPageSize(next);
      if (!submitted) return;
      const descriptor = getFacetDescriptor(activeFacet);
      if (!isFacetRunnable(descriptor, submitted, versionIndex, tokenId)) return;
      await runFacet(activeFacet, {
        subject: submitted,
        versionIndex,
        tokenId,
        pageSize: next,
      });
    },
    [activeFacet, runFacet, submitted, tokenId, versionIndex],
  );

  /** Version indices discovered by the versions facet, for the scope selector. */
  const versionOptions = useMemo(() => {
    const rows = search.versions.state.data ?? [];
    const options = rows
      .map((row: any) => Number(row?.versionIndex))
      .filter((value: number) => Number.isFinite(value));
    // The NFT page can include versions outside the current versions page.
    if (versionIndex !== undefined && !options.includes(versionIndex)) options.push(versionIndex);
    return options;
  }, [search.versions.state.data, versionIndex]);

  // Default the version scope to the first version the page has actually seen,
  // so version-scoped facets are one click away instead of one form fill away.
  const autoVersionApplied = useRef(false);
  useEffect(() => {
    if (versionIndex !== undefined || versionOptions.length === 0) return;
    if (autoVersionApplied.current) return;
    autoVersionApplied.current = true;
    setVersionIndexState(versionOptions[0]);
  }, [versionIndex, versionOptions]);

  useEffect(() => {
    autoVersionApplied.current = false;
  }, [submitted]);

  // `listPersonVersions` carries no mint state, so a version row cannot tell you
  // whether it became an NFT. `listVersionEndorsements` returns displayTokenIds and
  // endorsement counts for the same index window in a single call, so pull it
  // alongside every versions page rather than waiting for the stats tab.
  const versionsData = search.versions.state.data;
  const versionsOffset = search.versions.state.offset;
  const versionsAnchor = search.versions.state.anchor;
  const versionsLoading = search.versions.state.loading;
  const restartVersions = search.versions.state.restart;

  useLayoutEffect(() => {
    setVersionStats({});
    const rows = versionsData ?? [];
    if (!submitted || submitted.kind !== "personHash" || !personGateway) return;
    if (versionsLoading || rows.length === 0) return;

    let cancelled = false;
    void (async () => {
      try {
        const out = await personGateway.listVersionEndorsements(
          submitted.personHash,
          versionsOffset,
          rows.length,
          ...(versionsAnchor ? [versionsAnchor] : []),
        );
        if (cancelled) return;
        const next: Record<number, { tokenId: number | string; endorsementCount: number | string }> = {};
        (out.versionIndices ?? []).forEach((versionIndex, index) => {
          next[Number(versionIndex)] = {
            tokenId: out.displayTokenIds?.[index] ?? 0,
            endorsementCount: out.endorsementCounts?.[index] ?? 0,
          };
        });
        setVersionStats(next);
      } catch (error) {
        if (!cancelled && lostBlock(error)) restartVersions?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [personGateway, submitted, versionsData, versionsOffset, versionsLoading, versionsAnchor, restartVersions]);

  // Bare person hashes are unreadable. Names become public only once a version
  // is minted, so resolve the mints behind whichever list is on screen.
  const identityPairs = useMemo(() => {
    if (activeFacet === "children") {
      const hashes = search.children.state.data?.childHashes ?? [];
      const versions = search.children.state.data?.childVersions ?? [];
      return hashes.map((personHash, index) => ({
        personHash,
        versionIndex: Number(versions[index] ?? 0),
      }));
    }
    if (activeFacet === "accountVersions") {
      return accountFacets.versions.state.data.map((row) => ({
        personHash: row.personHash,
        versionIndex: row.versionIndex,
      }));
    }
    if (activeFacet === "accountEndorsements") {
      return accountFacets.endorsements.state.data.map((row) => ({
        personHash: row.personHash,
        versionIndex: row.versionIndex,
      }));
    }
    return [];
  }, [
    accountFacets.endorsements.state.data,
    accountFacets.versions.state.data,
    activeFacet,
    search.children.state.data,
  ]);

  const identityPage = activeFacet === "children"
    ? search.children.state
    : activeFacet === "accountVersions" ? accountFacets.versions.state : accountFacets.endorsements.state;
  const { anchor: identityAnchor, restart: restartIdentities } = identityPage;
  useLayoutEffect(() => {
    setRowIdentities({});
    if (!accountGateway || identityPairs.length === 0) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const resolved = await accountGateway.resolveMintedIdentities(
          identityPairs,
          ...(identityAnchor ? [identityAnchor] : []),
        );
        // Never let a gateway returning nothing turn the map into undefined.
        if (!cancelled) setRowIdentities(resolved ?? {});
      } catch (error) {
        if (!cancelled && lostBlock(error) && restartIdentities) {
          restartIdentities();
          return;
        }
        // Keep verified hashes visible and distinguish unavailable labels from unminted versions.
        if (!cancelled) setRowIdentities(Object.fromEntries(identityPairs.map(({ personHash, versionIndex }) =>
          [identityKey(personHash, versionIndex), { profileUnavailable: true }])));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accountGateway, identityPairs, identityAnchor, restartIdentities]);

  // A token id alone says nothing about who it is. Minting reveals the person
  // on-chain, so resolve it and show the identity above the facets.
  useEffect(() => {
    if (!submitted || submitted.kind !== "tokenId" || !personGateway) {
      setNftIdentity(null);
      return;
    }
    let cancelled = false;
    setNftIdentity(null);
    void (async () => {
      try {
        const details = await personGateway.getNFTDetails(String(submitted.tokenId));
        if (!cancelled) setNftIdentity(details);
      } catch {
        // Supplementary: the story query still works without the identity.
        if (!cancelled) setNftIdentity(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [personGateway, submitted]);

  const availableFacets = useMemo(() => getFacetsForSubject(submitted), [submitted]);

  const activeFacetState = useMemo(() => {
    switch (activeFacet) {
      case "versions":
        return search.versions.state;
      case "trustedEndorsers":
        return search.trustedEndorsers.state;
      case "endorsement":
        return search.endorsement.state;
      case "children":
        return search.children.state;
      case "storyRecords":
        return search.storyRecords.state;
      case "personNfts":
        return personNfts.state;
      case "accountVersions":
        return accountFacets.versions.state;
      case "accountEndorsements":
        return accountFacets.endorsements.state;
      case "accountNfts":
        return accountFacets.nfts.state;
      default:
        return search.versions.state;
    }
  }, [
    accountFacets,
    activeFacet,
    personNfts.state,
    search.children.state,
    search.endorsement.state,
    search.storyRecords.state,
    search.trustedEndorsers.state,
    search.versions.state,
  ]);

  const activeFacetActions = useMemo(() => {
    switch (activeFacet) {
      case "versions":
        return search.versions.actions;
      case "trustedEndorsers":
        return search.trustedEndorsers.actions;
      case "endorsement":
        return search.endorsement.actions;
      case "children":
        return search.children.actions;
      case "storyRecords":
        return search.storyRecords.actions;
      case "personNfts":
        return personNfts.actions;
      case "accountVersions":
        return accountFacets.versions.actions;
      case "accountEndorsements":
        return accountFacets.endorsements.actions;
      case "accountNfts":
        return accountFacets.nfts.actions;
      default:
        return search.versions.actions;
    }
  }, [
    accountFacets,
    activeFacet,
    personNfts.actions,
    search.children.actions,
    search.endorsement.actions,
    search.storyRecords.actions,
    search.trustedEndorsers.actions,
    search.versions.actions,
  ]);

  const activeRunnable = useMemo(
    () => isFacetRunnable(getFacetDescriptor(activeFacet), submitted, versionIndex, tokenId),
    [activeFacet, submitted, tokenId, versionIndex],
  );

  const retryActive = useCallback(async () => {
    if (!submitted || !activeRunnable) return;
    await runFacet(activeFacet, { subject: submitted, versionIndex, tokenId, pageSize });
  }, [activeFacet, activeRunnable, pageSize, runFacet, submitted, tokenId, versionIndex]);

  return {
    search,
    accountFacets,
    personNfts,
    t: search.t,
    onCopy: search.onCopy,
    queryInput,
    setQueryInput,
    subject,
    canSubmit,
    submitted,
    submit,
    searchFor,
    clear,
    recent,
    activeFacet,
    availableFacets,
    selectFacet,
    versionIndex,
    setVersionIndex,
    versionOptions,
    tokenId,
    setTokenId,
    tokenOptions,
    tokenForVersion,
    versionStats,
    focusVersion,
    focusToken,
    pageSize,
    changePageSize,
    activeFacetState,
    activeFacetActions,
    activeRunnable,
    retryActive,
    calculatorOpen,
    setCalculatorOpen,
    nftIdentity,
    rowIdentities,
    identityKey,
  };
}

export type UnifiedSearch = ReturnType<typeof useUnifiedSearch>;
export type { SearchPageController };
