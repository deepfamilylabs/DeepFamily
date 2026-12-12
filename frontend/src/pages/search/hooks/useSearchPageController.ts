import { zodResolver } from "@hookform/resolvers/zod";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import {
  getRecordTypeOptions,
  type RecordTypeOption,
  usePersonGateway,
  type PersonHashCalculatorHandle,
} from "../../../domains/person";
import { useTreeGateway } from "../../../domains/tree";
import { getFriendlyErrorMessage } from "../../../shared/lib/errors";
import { getStoryPresentation, type StoryRecord } from "../../../shared/model";
import { useToast } from "../../../shared/ui";
import {
  emptyChildrenPageData,
  emptyEndorsementStatsData,
  emptyTrustedEndorsersPageData,
  formatNumericError,
  getPreviousPageOffset,
  getWatchedNumber,
  MAX_SEARCH_PAGE_SIZE,
  sanitizeNumberInput,
  type ChildrenForm,
  type ChildrenPageData,
  type EndorsementStatsData,
  type EndorsementStatsForm,
  type PersonVersionsForm,
  type StoryRecordsForm,
  type TokenURIHistoryForm,
  type TrustedEndorsersForm,
  type TrustedEndorsersPageData,
} from "../model/searchPageModel";

const firstPage = { offset: 0, nextOffset: 0 };

function pageActions(
  page: typeof firstPage,
  pageSize: number,
  query: (offset: number) => Promise<void>,
) {
  return {
    next: () => query(page.nextOffset),
    prev: () => query(getPreviousPageOffset(page.offset, pageSize)),
  };
}

export function useSearchPageController() {
  const { t } = useTranslation();
  const toast = useToast();
  const personGateway = usePersonGateway();
  const treeGateway = useTreeGateway();
  const getQueryErrorMessage = useCallback(
    (error: unknown) => getFriendlyErrorMessage(error, t as any, t("search.queryFailed")),
    [t],
  );

  const schemas = useMemo(
    () => ({
      endorsementStats: z.object({
        personHash: z
          .string()
          .min(1, t("search.validation.hashRequired"))
          .regex(/^0x[a-fA-F0-9]{64}$/, t("search.validation.hashInvalid")),
        pageSize: z
          .number()
          .int({ message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .min(1, { message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .max(MAX_SEARCH_PAGE_SIZE, {
            message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }),
          }),
      }),
      tokenURIHistory: z.object({
        tokenId: z
          .number({ message: t("search.validation.tokenIdRequired") })
          .int({ message: t("search.validation.tokenIdRequired") })
          .min(1, { message: t("search.validation.tokenIdRequired") }),
        pageSize: z
          .number()
          .int({ message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .min(1, { message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .max(MAX_SEARCH_PAGE_SIZE, {
            message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }),
          }),
      }),
      personVersions: z.object({
        personHash: z
          .string()
          .min(1, t("search.validation.hashRequired"))
          .regex(/^0x[a-fA-F0-9]{64}$/, t("search.validation.hashInvalid")),
        pageSize: z
          .number()
          .int({ message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .min(1, { message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .max(MAX_SEARCH_PAGE_SIZE, {
            message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }),
          }),
      }),
      trustedEndorsers: z.object({
        personHash: z
          .string()
          .min(1, t("search.validation.hashRequired"))
          .regex(/^0x[a-fA-F0-9]{64}$/, t("search.validation.hashInvalid")),
        versionIndex: z
          .number({ message: t("search.validation.versionIndexRequiredOne") })
          .int({ message: t("search.validation.versionIndexRequiredOne") })
          .min(1, { message: t("search.validation.versionIndexRequiredOne") }),
        pageSize: z
          .number()
          .int({ message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .min(1, { message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .max(MAX_SEARCH_PAGE_SIZE, {
            message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }),
          }),
      }),
      storyRecords: z.object({
        tokenId: z
          .number({ message: t("search.validation.tokenIdRequired") })
          .int({ message: t("search.validation.tokenIdRequired") })
          .min(1, { message: t("search.validation.tokenIdRequired") }),
        pageSize: z
          .number()
          .int({ message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .min(1, { message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .max(MAX_SEARCH_PAGE_SIZE, {
            message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }),
          }),
      }),
      children: z.object({
        parentHash: z
          .string()
          .min(1, t("search.validation.hashRequired"))
          .regex(/^0x[a-fA-F0-9]{64}$/, t("search.validation.hashInvalid")),
        parentVersionIndex: z
          .number({ message: t("search.validation.versionIndexRequired") })
          .int({ message: t("search.validation.versionIndexRequired") })
          .min(0, { message: t("search.validation.versionIndexRequired") }),
        pageSize: z
          .number()
          .int({ message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .min(1, { message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }) })
          .max(MAX_SEARCH_PAGE_SIZE, {
            message: t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }),
          }),
      }),
    }),
    [t],
  );

  const tokenIdValidationMessage = useMemo(() => t("search.validation.tokenIdRequired"), [t]);
  const pageSizeValidationMessage = useMemo(
    () => t("search.validation.pageSizeRange", { max: MAX_SEARCH_PAGE_SIZE }),
    [t],
  );
  const versionIndexValidationMessage = useMemo(
    () => t("search.validation.versionIndexRequired"),
    [t],
  );
  const versionIndexOneValidationMessage = useMemo(
    () => t("search.validation.versionIndexRequiredOne"),
    [t],
  );

  const copyText = useCallback(async (text: string) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }, []);

  const onCopy = useCallback(
    async (text: string) => {
      const ok = await copyText(text);
      if (ok) {
        toast.success(t("search.copied"));
      } else {
        toast.error(t("search.copyFailed"));
      }
    },
    [copyText, t, toast],
  );

  const [endorsementPage, setEndorsementPage] = useState(firstPage);
  const [endorsementLoading, setEndorsementLoading] = useState<boolean>(false);
  const [endorsementError, setEndorsementError] = useState<string | null>(null);
  const [endorsementData, setEndorsementData] =
    useState<EndorsementStatsData>(emptyEndorsementStatsData);
  const [endorsementTotal, setEndorsementTotal] = useState<number>(0);
  const [endorsementHasMore, setEndorsementHasMore] = useState<boolean>(false);
  const [endorsementQueried, setEndorsementQueried] = useState<boolean>(false);

  const [uriPage, setUriPage] = useState(firstPage);
  const [uriLoading, setUriLoading] = useState<boolean>(false);
  const [uriError, setUriError] = useState<string | null>(null);
  const [uriData, setUriData] = useState<string[]>([]);
  const [uriTotal, setUriTotal] = useState<number>(0);
  const [uriHasMore, setUriHasMore] = useState<boolean>(false);
  const [uriQueried, setUriQueried] = useState<boolean>(false);

  const [versionsPage, setVersionsPage] = useState(firstPage);
  const [versionsLoading, setVersionsLoading] = useState<boolean>(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [versionsData, setVersionsData] = useState<any[]>([]);
  const [versionsTotal, setVersionsTotal] = useState<number>(0);
  const [versionsHasMore, setVersionsHasMore] = useState<boolean>(false);
  const [versionsQueried, setVersionsQueried] = useState<boolean>(false);

  const [trustedEndorsersPage, setTrustedEndorsersPage] = useState(firstPage);
  const [trustedEndorsersLoading, setTrustedEndorsersLoading] = useState<boolean>(false);
  const [trustedEndorsersError, setTrustedEndorsersError] = useState<string | null>(null);
  const [trustedEndorsersData, setTrustedEndorsersData] = useState<TrustedEndorsersPageData>(
    emptyTrustedEndorsersPageData,
  );
  const [trustedEndorsersTotal, setTrustedEndorsersTotal] = useState<number>(0);
  const [trustedEndorsersHasMore, setTrustedEndorsersHasMore] = useState<boolean>(false);
  const [trustedEndorsersQueried, setTrustedEndorsersQueried] = useState<boolean>(false);

  const [storyRecordsPage, setStoryRecordsPage] = useState(firstPage);
  const [storyRecordsLoading, setStoryRecordsLoading] = useState<boolean>(false);
  const [storyRecordsError, setStoryRecordsError] = useState<string | null>(null);
  const [storyRecordsData, setStoryRecordsData] = useState<StoryRecord[]>([]);
  const [storyRecordsTotal, setStoryRecordsTotal] = useState<number>(0);
  const [storyRecordsHasMore, setStoryRecordsHasMore] = useState<boolean>(false);
  const [storyRecordsQueried, setStoryRecordsQueried] = useState<boolean>(false);

  const [childrenPage, setChildrenPage] = useState(firstPage);
  const [childrenLoading, setChildrenLoading] = useState<boolean>(false);
  const [childrenError, setChildrenError] = useState<string | null>(null);
  const [childrenData, setChildrenData] = useState<ChildrenPageData>(emptyChildrenPageData);
  const [childrenTotal, setChildrenTotal] = useState<number>(0);
  const [childrenHasMore, setChildrenHasMore] = useState<boolean>(false);
  const [childrenQueried, setChildrenQueried] = useState<boolean>(false);

  const [hashHasPassphrase, setHashHasPassphrase] = useState(false);
  const hashCalcRef = useRef<PersonHashCalculatorHandle | null>(null);

  const endorsementForm = useForm<EndorsementStatsForm>({
    resolver: zodResolver(schemas.endorsementStats),
    defaultValues: { personHash: "", pageSize: MAX_SEARCH_PAGE_SIZE },
  });
  const uriForm = useForm<TokenURIHistoryForm>({
    resolver: zodResolver(schemas.tokenURIHistory),
    defaultValues: { tokenId: undefined as any, pageSize: MAX_SEARCH_PAGE_SIZE },
  });
  const versionsForm = useForm<PersonVersionsForm>({
    resolver: zodResolver(schemas.personVersions),
    defaultValues: { personHash: "", pageSize: MAX_SEARCH_PAGE_SIZE },
  });
  const trustedEndorsersForm = useForm<TrustedEndorsersForm>({
    resolver: zodResolver(schemas.trustedEndorsers),
    defaultValues: {
      personHash: "",
      versionIndex: undefined as any,
      pageSize: MAX_SEARCH_PAGE_SIZE,
    },
  });
  const storyRecordsForm = useForm<StoryRecordsForm>({
    resolver: zodResolver(schemas.storyRecords),
    defaultValues: { tokenId: undefined as any, pageSize: MAX_SEARCH_PAGE_SIZE },
  });
  const childrenForm = useForm<ChildrenForm>({
    resolver: zodResolver(schemas.children),
    defaultValues: {
      parentHash: "",
      parentVersionIndex: undefined as any,
      pageSize: MAX_SEARCH_PAGE_SIZE,
    },
  });

  const endorsementPageSize = Number(endorsementForm.watch("pageSize") || MAX_SEARCH_PAGE_SIZE);
  const uriPageSize = Number(uriForm.watch("pageSize") || MAX_SEARCH_PAGE_SIZE);
  const versionsPageSize = Number(versionsForm.watch("pageSize") || MAX_SEARCH_PAGE_SIZE);
  const trustedEndorsersPageSize = Number(
    trustedEndorsersForm.watch("pageSize") || MAX_SEARCH_PAGE_SIZE,
  );
  const storyRecordsPageSize = Number(storyRecordsForm.watch("pageSize") || MAX_SEARCH_PAGE_SIZE);
  const childrenPageSize = Number(childrenForm.watch("pageSize") || MAX_SEARCH_PAGE_SIZE);

  const recordTypeOptions = useMemo((): RecordTypeOption[] => getRecordTypeOptions(t), [t]);
  const getRecordTypeLabel = useCallback(
    (type: number) => {
      const numericType = Number.isFinite(type) ? Number(type) : 0;
      const match = recordTypeOptions.find((option) => option.value === numericType);
      return match ? match.label : t("recordTypes.unknown", "Unknown");
    },
    [recordTypeOptions, t],
  );

  const onHashPublicFormChange = useCallback(() => {
    const nextHasPassphrase = hashCalcRef.current?.hasPassphrase() ?? false;
    setHashHasPassphrase(nextHasPassphrase);
  }, []);

  const endorsementRequest = useRef<{
    gateway: typeof personGateway;
    data: EndorsementStatsForm;
    offset: number;
  } | null>(null);
  const onQueryEndorsementStats = useCallback(
    async (data: EndorsementStatsForm, offset = 0) => {
      const request = { gateway: personGateway, data, offset };
      endorsementRequest.current = request;
      setEndorsementQueried(true);
      if (offset === 0) {
        setEndorsementData(emptyEndorsementStatsData);
        setEndorsementTotal(0);
        setEndorsementHasMore(false);
        setEndorsementPage(firstPage);
      }
      setEndorsementLoading(true);
      setEndorsementError(null);
      try {
        if (!personGateway) throw new Error(t("search.queryFailed"));
        const out = await personGateway.listVersionEndorsements(
          data.personHash,
          request.offset,
          data.pageSize,
        );
        if (endorsementRequest.current !== request) return;
        const { versionIndices, endorsementCounts, displayTokenIds, totalVersions, hasMore, nextOffset } =
          out;
        setEndorsementData({ versionIndices, endorsementCounts, displayTokenIds });
        setEndorsementTotal(totalVersions);
        setEndorsementHasMore(hasMore);
        setEndorsementPage({ offset, nextOffset });
      } catch (error: any) {
        if (endorsementRequest.current === request) setEndorsementError(getQueryErrorMessage(error));
      } finally {
        if (endorsementRequest.current === request) setEndorsementLoading(false);
      }
    },
    [getQueryErrorMessage, personGateway, t],
  );

  const onResetEndorsementQuery = useCallback(() => {
    endorsementRequest.current = null;
    setEndorsementLoading(false);
    setEndorsementData(emptyEndorsementStatsData);
    setEndorsementTotal(0);
    setEndorsementHasMore(false);
    setEndorsementPage(firstPage);
    setEndorsementError(null);
    setEndorsementQueried(false);
  }, []);

  // A page includes wallet-specific display IDs. Reload the same window for a new viewer.
  useLayoutEffect(() => {
    const last = endorsementRequest.current;
    if (!last || last.gateway === personGateway) return;
    onResetEndorsementQuery();
    void onQueryEndorsementStats(last.data, last.offset);
  }, [personGateway, onQueryEndorsementStats, onResetEndorsementQuery]);

  const endorsementActions = pageActions(endorsementPage, endorsementPageSize, async (offset) => {
    await onQueryEndorsementStats(
      { personHash: endorsementForm.watch("personHash") || "", pageSize: endorsementPageSize },
      offset,
    );
  });

  const uriRequest = useRef(0);
  const onQueryTokenURIHistory = useCallback(
    async (data: TokenURIHistoryForm, offset = 0) => {
      const request = ++uriRequest.current;
      setUriQueried(true);
      if (offset === 0) {
        setUriData([]);
        setUriTotal(0);
        setUriHasMore(false);
        setUriPage(firstPage);
      }
      setUriLoading(true);
      setUriError(null);
      try {
        if (!personGateway) throw new Error(t("search.queryFailed"));
        if (data.tokenId === undefined || !Number.isFinite(data.tokenId)) {
          throw new Error(t("search.validation.tokenIdRequired"));
        }
        const out = await personGateway.listTokenUriHistory(data.tokenId, offset, data.pageSize);
        const { uris, totalCount, hasMore, nextOffset } = out;
        if (request !== uriRequest.current) return;
        setUriData(uris);
        setUriTotal(totalCount);
        setUriHasMore(hasMore);
        setUriPage({ offset, nextOffset });
      } catch (error: any) {
        if (request === uriRequest.current) setUriError(getQueryErrorMessage(error));
      } finally {
        if (request === uriRequest.current) setUriLoading(false);
      }
    },
    [getQueryErrorMessage, personGateway, t],
  );

  const onResetUriQuery = useCallback(() => {
    uriRequest.current++;
    setUriLoading(false);
    setUriData([]);
    setUriTotal(0);
    setUriHasMore(false);
    setUriPage(firstPage);
    setUriError(null);
    setUriQueried(false);
  }, []);

  const uriActions = pageActions(uriPage, uriPageSize, async (offset) => {
    const tokenId = getWatchedNumber(uriForm.watch("tokenId"));
    if (tokenId === undefined) {
      setUriError(t("search.validation.tokenIdRequired"));
      return;
    }
    await onQueryTokenURIHistory({ tokenId, pageSize: uriPageSize }, offset);
  });

  const onQueryPersonVersions = useCallback(
    async (data: PersonVersionsForm, offset = 0) => {
      setVersionsQueried(true);
      if (offset === 0) {
        setVersionsData([]);
        setVersionsTotal(0);
        setVersionsHasMore(false);
        setVersionsPage(firstPage);
      }
      setVersionsLoading(true);
      setVersionsError(null);
      try {
        if (!treeGateway) throw new Error(t("search.queryFailed"));
        const out = await treeGateway.listPersonVersionsPage(
          data.personHash,
          offset,
          data.pageSize,
        );
        const { versions, totalCount, hasMore, nextOffset } = out;
        setVersionsData(versions);
        setVersionsTotal(totalCount);
        setVersionsHasMore(hasMore);
        setVersionsPage({ offset, nextOffset });
      } catch (error: any) {
        setVersionsError(getQueryErrorMessage(error));
      } finally {
        setVersionsLoading(false);
      }
    },
    [getQueryErrorMessage, t, treeGateway],
  );

  const onResetVersionsQuery = useCallback(() => {
    setVersionsData([]);
    setVersionsTotal(0);
    setVersionsHasMore(false);
    setVersionsPage(firstPage);
    setVersionsError(null);
    setVersionsQueried(false);
  }, []);

  const versionsActions = pageActions(versionsPage, versionsPageSize, async (offset) => {
    await onQueryPersonVersions(
      { personHash: versionsForm.watch("personHash") || "", pageSize: versionsPageSize },
      offset,
    );
  });

  const onQueryTrustedEndorsers = useCallback(
    async (data: TrustedEndorsersForm, offset = 0) => {
      setTrustedEndorsersQueried(true);
      if (offset === 0) {
        setTrustedEndorsersData(emptyTrustedEndorsersPageData);
        setTrustedEndorsersTotal(0);
        setTrustedEndorsersHasMore(false);
        setTrustedEndorsersPage(firstPage);
      }
      setTrustedEndorsersLoading(true);
      setTrustedEndorsersError(null);
      try {
        if (!treeGateway) throw new Error(t("search.queryFailed"));
        const versionIndex = Number(data.versionIndex);
        if (!Number.isFinite(versionIndex) || versionIndex < 1) {
          throw new Error(t("search.validation.versionIndexRequiredOne"));
        }
        const out = await treeGateway.listTrustedEndorsersPage(
          data.personHash,
          versionIndex,
          offset,
          data.pageSize,
        );
        const { accounts, totalCount, hasMore, nextOffset } = out;
        setTrustedEndorsersData({ accounts });
        setTrustedEndorsersTotal(totalCount);
        setTrustedEndorsersHasMore(hasMore);
        setTrustedEndorsersPage({ offset, nextOffset });
      } catch (error: any) {
        setTrustedEndorsersError(getQueryErrorMessage(error));
      } finally {
        setTrustedEndorsersLoading(false);
      }
    },
    [getQueryErrorMessage, t, treeGateway],
  );

  const onResetTrustedEndorsersQuery = useCallback(() => {
    setTrustedEndorsersData(emptyTrustedEndorsersPageData);
    setTrustedEndorsersTotal(0);
    setTrustedEndorsersHasMore(false);
    setTrustedEndorsersPage(firstPage);
    setTrustedEndorsersError(null);
    setTrustedEndorsersQueried(false);
  }, []);

  const trustedEndorsersActions = pageActions(trustedEndorsersPage, trustedEndorsersPageSize, async (offset) => {
    const versionIndex = getWatchedNumber(trustedEndorsersForm.watch("versionIndex"));
    if (versionIndex === undefined || versionIndex < 1) {
      setTrustedEndorsersError(t("search.validation.versionIndexRequiredOne"));
      return;
    }
    await onQueryTrustedEndorsers(
      {
        personHash: trustedEndorsersForm.watch("personHash") || "",
        versionIndex,
        pageSize: trustedEndorsersPageSize,
      },
      offset,
    );
  });

  const storyRecordsRequest = useRef(0);
  const onQueryStoryRecords = useCallback(
    async (data: StoryRecordsForm, offset = 0) => {
      const request = ++storyRecordsRequest.current;
      setStoryRecordsQueried(true);
      if (offset === 0) {
        setStoryRecordsData([]);
        setStoryRecordsTotal(0);
        setStoryRecordsHasMore(false);
        setStoryRecordsPage(firstPage);
      }
      setStoryRecordsLoading(true);
      setStoryRecordsError(null);
      try {
        if (!personGateway) throw new Error(t("search.queryFailed"));
        if (data.tokenId === undefined || !Number.isFinite(data.tokenId)) {
          throw new Error(t("search.validation.tokenIdRequired"));
        }
        const metadata = await personGateway.getStoryMetadata(String(data.tokenId));
        if (request !== storyRecordsRequest.current) return;
        const biographyOffset = metadata.biographyPayloadLength !== undefined ? 1 : 0;
        const out = await personGateway.listStoryRecordsPage(
          data.tokenId,
          offset + biographyOffset,
          data.pageSize,
        );
        const story = getStoryPresentation(out.records, {
          ...metadata,
          totalRecords: out.totalRecords,
        });
        if (request !== storyRecordsRequest.current) return;
        setStoryRecordsData(story.records);
        setStoryRecordsTotal(story.totalRecords);
        setStoryRecordsHasMore(out.hasMore);
        setStoryRecordsPage({ offset, nextOffset: Math.max(0, out.nextOffset - biographyOffset) });
      } catch (error: any) {
        if (request === storyRecordsRequest.current) setStoryRecordsError(getQueryErrorMessage(error));
      } finally {
        if (request === storyRecordsRequest.current) setStoryRecordsLoading(false);
      }
    },
    [getQueryErrorMessage, personGateway, t],
  );

  const onResetStoryRecordsQuery = useCallback(() => {
    storyRecordsRequest.current++;
    setStoryRecordsLoading(false);
    setStoryRecordsData([]);
    setStoryRecordsTotal(0);
    setStoryRecordsHasMore(false);
    setStoryRecordsPage(firstPage);
    setStoryRecordsError(null);
    setStoryRecordsQueried(false);
  }, []);

  const storyRecordsActions = pageActions(storyRecordsPage, storyRecordsPageSize, async (offset) => {
    const tokenId = getWatchedNumber(storyRecordsForm.watch("tokenId"));
    if (tokenId === undefined) {
      setStoryRecordsError(t("search.validation.tokenIdRequired"));
      return;
    }
    await onQueryStoryRecords({ tokenId, pageSize: storyRecordsPageSize }, offset);
  });

  const onQueryChildren = useCallback(
    async (data: ChildrenForm, offset = 0) => {
      setChildrenQueried(true);
      if (offset === 0) {
        setChildrenData(emptyChildrenPageData);
        setChildrenTotal(0);
        setChildrenHasMore(false);
        setChildrenPage(firstPage);
      }
      setChildrenLoading(true);
      setChildrenError(null);
      try {
        if (!treeGateway) throw new Error(t("search.queryFailed"));
        const parentVersionIndex = Number(data.parentVersionIndex);
        if (!Number.isFinite(parentVersionIndex)) {
          throw new Error("Invalid parent version index");
        }
        const out = await treeGateway.listChildrenPage(
          data.parentHash,
          parentVersionIndex,
          offset,
          data.pageSize,
        );
        const { childHashes, childVersions, totalChildren, hasMore, nextOffset } = out;
        setChildrenData({ childHashes, childVersions });
        setChildrenTotal(totalChildren);
        setChildrenHasMore(hasMore);
        setChildrenPage({ offset, nextOffset });
      } catch (error: any) {
        setChildrenError(getQueryErrorMessage(error));
      } finally {
        setChildrenLoading(false);
      }
    },
    [getQueryErrorMessage, t, treeGateway],
  );

  const onResetChildrenQuery = useCallback(() => {
    setChildrenData(emptyChildrenPageData);
    setChildrenTotal(0);
    setChildrenHasMore(false);
    setChildrenPage(firstPage);
    setChildrenError(null);
    setChildrenQueried(false);
  }, []);

  const childrenActions = pageActions(childrenPage, childrenPageSize, async (offset) => {
    const parentVersionIndex = getWatchedNumber(childrenForm.watch("parentVersionIndex"));
    if (parentVersionIndex === undefined) {
      setChildrenError(t("search.validation.versionIndexRequired"));
      return;
    }
    await onQueryChildren(
      {
        parentHash: childrenForm.watch("parentHash") || "",
        parentVersionIndex,
        pageSize: childrenPageSize,
      },
      offset,
    );
  });

  return {
    t,
    sanitizeNumberInput,
    formatNumericError,
    validationMessages: {
      tokenId: tokenIdValidationMessage,
      pageSize: pageSizeValidationMessage,
      versionIndex: versionIndexValidationMessage,
      versionIndexOne: versionIndexOneValidationMessage,
    },
    onCopy,
    hash: {
      hashCalcRef,
      hasPassphrase: hashHasPassphrase,
      onPublicFormChange: onHashPublicFormChange,
    },
    recordTypes: {
      getRecordTypeLabel,
    },
    versions: {
      form: versionsForm,
      state: {
        data: versionsData,
        total: versionsTotal,
        offset: versionsPage.offset,
        loading: versionsLoading,
        error: versionsError,
        queried: versionsQueried,
        hasMore: versionsHasMore,
      },
      actions: {
        query: onQueryPersonVersions,
        reset: onResetVersionsQuery,
        ...versionsActions,
      },
    },
    endorsement: {
      form: endorsementForm,
      state: {
        data: endorsementData,
        total: endorsementTotal,
        offset: endorsementPage.offset,
        loading: endorsementLoading,
        error: endorsementError,
        queried: endorsementQueried,
        hasMore: endorsementHasMore,
      },
      actions: {
        query: onQueryEndorsementStats,
        reset: onResetEndorsementQuery,
        ...endorsementActions,
      },
    },
    trustedEndorsers: {
      form: trustedEndorsersForm,
      state: {
        data: trustedEndorsersData,
        total: trustedEndorsersTotal,
        offset: trustedEndorsersPage.offset,
        loading: trustedEndorsersLoading,
        error: trustedEndorsersError,
        queried: trustedEndorsersQueried,
        hasMore: trustedEndorsersHasMore,
      },
      actions: {
        query: onQueryTrustedEndorsers,
        reset: onResetTrustedEndorsersQuery,
        ...trustedEndorsersActions,
      },
    },
    children: {
      form: childrenForm,
      state: {
        data: childrenData,
        total: childrenTotal,
        offset: childrenPage.offset,
        loading: childrenLoading,
        error: childrenError,
        queried: childrenQueried,
        hasMore: childrenHasMore,
      },
      actions: {
        query: onQueryChildren,
        reset: onResetChildrenQuery,
        ...childrenActions,
      },
    },
    storyRecords: {
      form: storyRecordsForm,
      state: {
        data: storyRecordsData,
        total: storyRecordsTotal,
        offset: storyRecordsPage.offset,
        loading: storyRecordsLoading,
        error: storyRecordsError,
        queried: storyRecordsQueried,
        hasMore: storyRecordsHasMore,
      },
      actions: {
        query: onQueryStoryRecords,
        reset: onResetStoryRecordsQuery,
        ...storyRecordsActions,
      },
    },
    uri: {
      form: uriForm,
      state: {
        data: uriData,
        total: uriTotal,
        offset: uriPage.offset,
        loading: uriLoading,
        error: uriError,
        queried: uriQueried,
        hasMore: uriHasMore,
      },
      actions: {
        query: onQueryTokenURIHistory,
        reset: onResetUriQuery,
        ...uriActions,
      },
    },
  };
}

export type SearchPageController = ReturnType<typeof useSearchPageController>;
