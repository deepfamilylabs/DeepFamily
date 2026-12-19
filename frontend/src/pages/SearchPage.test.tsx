// @vitest-environment jsdom
import React, { forwardRef, useEffect, useImperativeHandle } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STORY_BIOGRAPHY_SCHEMA_ID, STORY_ENVELOPE_SCHEMA_ID } from "@deepfamily/protocol-core";
import SearchPage from "./SearchPage";
import { usePersonNftFacet } from "./search/hooks/useResultFacets";

const personHashA = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const personHashB = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const walletAddress = "0xcccccccccccccccccccccccccccccccccccccccc";

const mocks = vi.hoisted(() => ({
  toastShow: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  personGateway: {
    listVersionEndorsements: vi.fn(),
    listPersonNfts: vi.fn(),
    withStorySnapshot: vi.fn(),
    listStoryRecordsPage: vi.fn(),
    getStoryMetadata: vi.fn(),
    getNFTDetails: vi.fn(),
  },
  treeGateway: {
    listPersonVersionsPage: vi.fn(),
    listChildrenPage: vi.fn(),
    listTrustedEndorsersPage: vi.fn(),
  },
  accountGateway: {
    listVersionsByCreator: vi.fn(),
    listEndorsementsByAccount: vi.fn(),
    listNftsByOwner: vi.fn(),
    resolveMintedIdentities: vi.fn(),
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallbackOrOptions?: string | Record<string, unknown>, options?: any) => {
      if (typeof fallbackOrOptions === "string") {
        return fallbackOrOptions.replace(/{{\s*(\w+)\s*}}/g, (_match, name) =>
          String(options?.[name] ?? ""),
        );
      }
      if (fallbackOrOptions && typeof fallbackOrOptions === "object") {
        return String(fallbackOrOptions.defaultValue ?? key).replace(
          /{{\s*(\w+)\s*}}/g,
          (_match, name) => String((fallbackOrOptions as Record<string, unknown>)[name] ?? ""),
        );
      }
      return key;
    },
  }),
}));

vi.mock("../shared/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/ui")>();
  return {
    ...actual,
    useToast: () => ({
      show: mocks.toastShow,
      success: mocks.toastSuccess,
      error: mocks.toastError,
    }),
  };
});

vi.mock("../domains/config", () => ({ useConfig: () => ({}) }));

vi.mock("../domains/tree", () => ({
  useTreeGateway: () => mocks.treeGateway,
}));

vi.mock("../domains/person", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../domains/person")>();
  return {
    ...actual,
    usePersonGateway: () => mocks.personGateway,
    useAccountGateway: () => mocks.accountGateway,
    PersonHashCalculator: forwardRef((props: any, ref) => {
      useImperativeHandle(ref, () => ({
        hasPassphrase: () => false,
      }));

      useEffect(() => {
        props.onPublicFormChange?.();
      }, [props]);

      return (
        <div data-testid="person-hash-calculator">
          <button type="button" onClick={() => props.onComputedHashChange?.(personHashA)}>
            Emit calculator hash A
          </button>
          <button type="button" onClick={() => props.onComputedHashChange?.(personHashB)}>
            Emit calculator hash B
          </button>
          <button type="button" onClick={() => props.onComputedHashChange?.("")}>
            Invalidate calculator hash
          </button>
        </div>
      );
    }),
  };
});

function renderPage() {
  return render(
    <MemoryRouter>
      <SearchPage />
    </MemoryRouter>,
  );
}

function switchViewer(view: ReturnType<typeof renderPage>) {
  // usePersonGateway returns a fresh gateway for the new connected address.
  mocks.personGateway = { ...mocks.personGateway };
  view.rerender(<MemoryRouter><SearchPage /></MemoryRouter>);
}

function queryBox() {
  return screen.getByLabelText("Search the chain");
}

function submitQuery(value: string) {
  const input = queryBox();
  fireEvent.change(input, { target: { value } });
  const form = input.closest("form");
  expect(form).toBeTruthy();
  fireEvent.submit(form!);
}

const versionsPage1 = {
  versions: [
    {
      versionIndex: 2,
      addedBy: "0x00000000000000000000000000000000000000aa",
      timestamp: 1710000000,
      fatherHash: personHashB,
      fatherVersionIndex: 1,
      motherHash: personHashA,
      motherVersionIndex: 3,
    },
  ],
  totalCount: 3,
  hasMore: true,
  nextOffset: 1,
};

describe("SearchPage", () => {
  beforeEach(() => {
    mocks.toastShow.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
    mocks.personGateway.listVersionEndorsements.mockReset();
    mocks.personGateway.listPersonNfts.mockReset();
    mocks.personGateway.withStorySnapshot.mockImplementation((read) => read(mocks.personGateway));
    mocks.personGateway.listStoryRecordsPage.mockReset();
    mocks.personGateway.getStoryMetadata.mockReset();
    mocks.personGateway.getStoryMetadata.mockResolvedValue({
      totalRecords: 0,
      totalPayloadLength: 0,
      recordsHead: "0xstory",
      lastUpdateTime: 1710000000,
      isSealed: false,
    });
    mocks.personGateway.getNFTDetails.mockReset();
    mocks.treeGateway.listPersonVersionsPage.mockReset();
    mocks.treeGateway.listChildrenPage.mockReset();
    mocks.treeGateway.listTrustedEndorsersPage.mockReset();
    mocks.accountGateway.listVersionsByCreator.mockReset();
    mocks.accountGateway.listEndorsementsByAccount.mockReset();
    mocks.accountGateway.listNftsByOwner.mockReset();
    mocks.accountGateway.resolveMintedIdentities.mockReset();
    mocks.accountGateway.resolveMintedIdentities.mockResolvedValue({});
    window.localStorage.clear();
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("clears an invalidated calculator hash but preserves a manually entered query", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "search.hashCalculator.title" }));
    fireEvent.click(screen.getByRole("button", { name: "Emit calculator hash A" }));
    expect((queryBox() as HTMLInputElement).value).toBe(personHashA);

    fireEvent.click(screen.getByRole("button", { name: "Invalidate calculator hash" }));
    expect((queryBox() as HTMLInputElement).value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Emit calculator hash B" }));
    expect((queryBox() as HTMLInputElement).value).toBe(personHashB);
    fireEvent.change(queryBox(), { target: { value: walletAddress } });
    fireEvent.click(screen.getByRole("button", { name: "Invalidate calculator hash" }));
    expect((queryBox() as HTMLInputElement).value).toBe(walletAddress);
  });

  it("returns from a short last page to the correct version and endorsement window", async () => {
    const list = mocks.treeGateway.listPersonVersionsPage;
    list.mockImplementation(async (_hash, offset, limit) => {
      const end = Math.min(250, offset + limit);
      return {
        versions: Array.from({ length: end - offset }, (_, i) => ({
          ...versionsPage1.versions[0], versionIndex: offset + i + 1,
        })),
        totalCount: 250, hasMore: end < 250, nextOffset: end,
      };
    });
    mocks.personGateway.listVersionEndorsements.mockResolvedValue({ versionIndices: [] });
    renderPage();
    submitQuery(personHashA);
    const button = (name: string) => screen.getByText(name, { selector: "button" }) as HTMLButtonElement;
    for (const [offset, action] of [[0, "search.next"], [100, "search.next"], [200, "search.prev"]] as const) {
      await waitFor(() => expect(mocks.personGateway.listVersionEndorsements).toHaveBeenLastCalledWith(
        personHashA, offset, Math.min(100, 250 - offset),
      ));
      expect(button("search.prev").disabled).toBe(offset === 0);
      fireEvent.click(button(action));
    }
    await waitFor(() => expect(mocks.personGateway.listVersionEndorsements).toHaveBeenLastCalledWith(personHashA, 100, 100));
    expect(list.mock.calls.map((call) => call[1])).toEqual([0, 100, 200, 100]);
  });

  it("retains the versions cursor when paging back to zero and starts fresh on resubmit", async () => {
    const list = mocks.treeGateway.listPersonVersionsPage;
    list.mockImplementation(async (_hash, offset) => ({
      ...versionsPage1, hasMore: offset === 0, nextOffset: offset + 100, totalCount: 101,
    }));
    mocks.personGateway.listVersionEndorsements.mockResolvedValue({ versionIndices: [] });
    renderPage();
    submitQuery(personHashA);
    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    const cursor = list.mock.calls[0][3];
    expect(cursor).toBeDefined();
    for (const [action, offset] of [["search.next", 100], ["search.prev", 0]] as const) {
      fireEvent.click(await screen.findByText(action, {selector: "button"}));
      await waitFor(() => expect(list.mock.calls[list.mock.calls.length - 1]?.[1]).toBe(offset));
      expect(list.mock.calls[list.mock.calls.length - 1]?.[3]).toBe(cursor);
    }
    submitQuery(personHashA);
    await waitFor(() => expect(list).toHaveBeenCalledTimes(4));
    expect(list.mock.calls[3][3]).not.toBe(cursor);
  });

  it("resolves a person hash from the single query box and paginates its versions", async () => {
    mocks.treeGateway.listPersonVersionsPage
      .mockResolvedValueOnce(versionsPage1)
      .mockResolvedValueOnce({
        versions: [
          {
            versionIndex: 3,
            addedBy: "0x00000000000000000000000000000000000000bb",
            timestamp: 1710000100,
            fatherHash: personHashB,
            fatherVersionIndex: 1,
            motherHash: personHashA,
            motherVersionIndex: 3,
          },
        ],
        totalCount: 3,
        hasMore: false,
        nextOffset: 2,
      });

    renderPage();
    submitQuery(personHashA);

    await waitFor(() =>
      expect(mocks.treeGateway.listPersonVersionsPage).toHaveBeenCalledWith(personHashA, 0, 100, expect.any(Object)),
    );
    expect(await screen.findByText("v2")).toBeTruthy();
    expect(screen.getAllByTitle(personHashB).length).toBeGreaterThan(0);
    expect(screen.getByText("search.totalResults: 3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "search.next" }));

    await waitFor(() =>
      expect(mocks.treeGateway.listPersonVersionsPage).toHaveBeenLastCalledWith(
        personHashA,
        1,
        100,
        expect.any(Object),
      ),
    );
    expect(await screen.findByText("v3")).toBeTruthy();
  });

  it("shows mint and endorsement state on version rows without opening the stats tab", async () => {
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.personGateway.listVersionEndorsements.mockResolvedValue({
      versionIndices: [2],
      endorsementCounts: [9],
      displayTokenIds: [128],
      totalVersions: 1,
      hasMore: false,
      nextOffset: 1,
    });

    renderPage();
    submitQuery(personHashA);

    await waitFor(() => expect(mocks.treeGateway.listPersonVersionsPage).toHaveBeenCalled());
    // Enrichment covers exactly the index window the versions page returned.
    await waitFor(() =>
      expect(mocks.personGateway.listVersionEndorsements).toHaveBeenCalledWith(personHashA, 0, 1),
    );

    expect(await screen.findByText("NFT #128")).toBeTruthy();
    expect(screen.getByText("9")).toBeTruthy();
  });

  it("restarts the whole version page once when its label snapshot disappears", async () => {
    const list = mocks.treeGateway.listPersonVersionsPage;
    list.mockResolvedValueOnce({ ...versionsPage1, anchor: { epoch: {} } })
      .mockResolvedValue({ ...versionsPage1, anchor: { epoch: {} }, totalCount: "9007199254740993" });
    const stats = mocks.personGateway.listVersionEndorsements;
    stats.mockRejectedValueOnce(new Error("missing trie node"))
      .mockResolvedValue({ versionIndices: [2], displayTokenIds: [128], endorsementCounts: [9] });
    renderPage();
    submitQuery(personHashA);
    expect(await screen.findByText("NFT #128")).toBeTruthy();
    expect(screen.getByText("search.totalResults: 9007199254740993")).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[0][3]).not.toBe(list.mock.calls[1][3]);
    expect(stats.mock.calls[0][3]).not.toBe(stats.mock.calls[1][3]);
  });

  it("reloads the active endorsement page for a new wallet and ignores the previous wallet's late reply", async () => {
    const stats = (token: number) => ({
      versionIndices: [2], displayTokenIds: [token], endorsementCounts: [1],
      totalVersions: 1, hasMore: false, nextOffset: 1,
    });
    let resolveOld!: (data: ReturnType<typeof stats>) => void;
    const oldPage = new Promise<ReturnType<typeof stats>>((resolve) => { resolveOld = resolve; });
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.personGateway.listVersionEndorsements
      .mockResolvedValueOnce(stats(91))
      .mockReturnValueOnce(oldPage)
      .mockResolvedValue(stats(128));
    const view = renderPage();
    submitQuery(personHashA);
    await screen.findByText("NFT #91");
    fireEvent.click(screen.getByRole("tab", { name: /Endorsement stats/ }));
    await waitFor(() => expect(mocks.personGateway.listVersionEndorsements).toHaveBeenCalledTimes(2));
    switchViewer(view);
    expect(await screen.findByText("#128")).toBeTruthy();
    await act(async () => { resolveOld(stats(91)); });
    expect(screen.queryByText("#91")).toBeNull();
    expect(screen.getByText("#128")).toBeTruthy();
  });

  it("changes an automatically selected NFT with the wallet and discards stale story results", async () => {
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.personGateway.listVersionEndorsements
      .mockResolvedValueOnce({ versionIndices: [2], displayTokenIds: [91] })
      .mockResolvedValue({ versionIndices: [2], displayTokenIds: [128] });
    const page = (content: string) => ({
      records: [{ title: "", content, recordType: 1, recordIndex: 0, payloadHash: "0x1234", author: "0x9876" }],
      totalRecords: 1, hasMore: false, nextOffset: 1,
    });
    let resolveOld!: (data: ReturnType<typeof page>) => void;
    mocks.personGateway.listStoryRecordsPage
      .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValue(page("Latest story"));
    const view = renderPage();
    submitQuery(personHashA);
    await screen.findByText("NFT #91");
    fireEvent.click(screen.getByRole("tab", { name: /Story records/ }));
    await waitFor(() => expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenCalledWith(91, 0, 100));
    switchViewer(view);
    expect(await screen.findByText("#128")).toBeTruthy();
    await waitFor(() => expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenLastCalledWith(128, 0, 100));
    await act(async () => { resolveOld(page("Previous story")); });
    expect(screen.getByText("Latest story")).toBeTruthy();
    expect(screen.queryByText("Previous story")).toBeNull();
  });

  it("keeps the cursor on next and previous NFT pages, including a short last page", async () => {
    const gateway = mocks.personGateway;
    gateway.listPersonNfts.mockImplementation(async (_hash, start, size) => ({
      rows: ["1", "2", "4", "3", "5"].slice(start, start + size).map((tokenId) => ({tokenId})),
      totalCount: 5, hasMore: start+size < 5, nextOffset: Math.min(start+size,5), truncated: false,
    }));
    const { result } = renderHook(usePersonNftFacet);
    const tokens = () => result.current.state.data.map((row) => row.tokenId);
    await act(async () => result.current.actions.query(personHashA, 2));
    expect(result.current.state).toMatchObject({ offset: 0, total: 5, hasMore: true });
    expect(tokens()).toEqual(["1", "2"]);
    await act(async () => result.current.actions.next());
    expect(tokens()).toEqual(["4", "3"]);
    await act(async () => result.current.actions.next());
    expect(result.current.state).toMatchObject({ offset: 4, total: 5, hasMore: false });
    expect(tokens()).toEqual(["5"]);
    await act(async () => result.current.actions.prev());
    expect(tokens()).toEqual(["4", "3"]);
    expect(result.current.state.offset).toBe(2);
    const cursors = gateway.listPersonNfts.mock.calls.map((call) => call[3]);
    expect(cursors).toHaveLength(4);
    expect(new Set(cursors).size).toBe(1);
  });

  it("keeps the chosen older submission across wallet switches on the story tab", async () => {
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.personGateway.listVersionEndorsements.mockResolvedValue({
      versionIndices: [2], displayTokenIds: [128], tokenCounts: [2], hasMore: false,
    });
    mocks.personGateway.listPersonNfts.mockResolvedValue({
      totalCount: 2, nextOffset: 2, hasMore: false, truncated: false,
      rows: [
        { tokenId: "91", versionIndex: 2, cumulativeEndorsementCount: 3n },
        { tokenId: "128", versionIndex: 2, cumulativeEndorsementCount: 0n },
      ],
    });
    mocks.personGateway.listStoryRecordsPage.mockResolvedValue({
      records: [], totalRecords: 0, hasMore: false, nextOffset: 0,
    });

    const view = renderPage();
    submitQuery(personHashA);
    await screen.findByText("NFT #128");
    fireEvent.click(screen.getByRole("tab", { name: /NFTs/ }));
    expect(await screen.findByText("#91")).toBeTruthy();
    expect(screen.getByText("#128")).toBeTruthy();
    expect(screen.getByText("search.totalResults: 2")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Story records" })[0]);
    await waitFor(() =>
      expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenCalledWith("91", 0, 100),
    );
    expect(screen.getByText("#91")).toBeTruthy();
    switchViewer(view);
    expect(screen.getByText("#91")).toBeTruthy();
  });

  it.each(["  Mathematical legacy 😀  ", "", " \t "])(
    "offers a person's NFT tab with a named biography or its fallback (%j)",
    async (storyTitle) => {
      mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
      mocks.personGateway.listVersionEndorsements.mockResolvedValue({
        versionIndices: [2, 3],
        endorsementCounts: [9, 1],
        displayTokenIds: [128, 0],
        tokenCounts: [1, 0],
        totalVersions: 2,
        hasMore: false,
        nextOffset: 2,
      });
      mocks.personGateway.listPersonNfts.mockResolvedValue({
        totalCount: 1, nextOffset: 1, hasMore: false, truncated: false,
        rows: [{ tokenId: "128", versionIndex: 2, cumulativeEndorsementCount: 6n,
          core: { fullName: "Ada Lovelace", gender: 2, birthYear: 1815, birthPlace: "London" } }],
      });
      mocks.personGateway.getNFTDetails.mockResolvedValue({
        personHash: personHashA,
        versionIndex: 2,
        version: {},
        core: {
          fullName: "Ada Lovelace",
          gender: 2,
          birthYear: 1815,
          birthPlace: "London",
          nftPublicStory: "Wrote the first algorithm intended for a machine.",
          nftPublicStoryTitle: storyTitle,
        },
      });

      renderPage();
      submitQuery(personHashA);
      await waitFor(() => expect(mocks.treeGateway.listPersonVersionsPage).toHaveBeenCalled());

      fireEvent.click(screen.getByRole("tab", { name: /NFTs/ }));

      expect(await screen.findByText("Ada Lovelace")).toBeTruthy();
      expect(mocks.personGateway.getNFTDetails).not.toHaveBeenCalled();
      expect(screen.getByText("Female")).toBeTruthy();
      expect(screen.getByText(/London/)).toBeTruthy();
      expect(screen.getByText(/1815/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Biography" }));
      expect(await screen.findByText("Wrote the first algorithm intended for a machine.")).toBeTruthy();
      const titleHeading = screen.getByRole("heading", {
        name: storyTitle.trim() || "Biography",
      });
      expect(titleHeading.textContent).toBe(storyTitle.trim() ? storyTitle : "Biography");
      expect(screen.getByTitle("Cumulative endorsements").textContent).toBe("6");
      // A minted row links to the token's canonical page.
      const wiki = screen.getByRole("link", { name: /Encyclopedia/ });
      expect(wiki.getAttribute("href")).toBe("/person/128");
      // A new tab keeps the search behind it; same-tab navigation would drop it.
      expect(wiki.getAttribute("target")).toBe("_blank");
      expect(wiki.getAttribute("rel")).toContain("noopener");
      // v3 was never minted (token id 0), so it must not appear as an NFT row.
      expect(screen.queryByText("#0")).toBeNull();

      // Clicking the token id resolves it as a subject in its own right.
      mocks.personGateway.listStoryRecordsPage.mockResolvedValue({
        records: [],
        totalRecords: 0,
        hasMore: false,
        nextOffset: 0,
      });
      fireEvent.click(screen.getByRole("button", { name: "#128" }));

      await waitFor(() =>
        expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenCalledWith(128, 0, 100),
      );
      expect(await screen.findByText(/familyTree.nodeDetail.tokenId/)).toBeTruthy();
    },
  );

  it("follows a creator address straight from a version row", async () => {
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.accountGateway.listVersionsByCreator.mockResolvedValue({
      rows: [],
      totalCount: 0,
      hasMore: false,
      nextOffset: 0,
      truncated: false,
    });

    renderPage();
    submitQuery(personHashA);
    await waitFor(() => expect(mocks.treeGateway.listPersonVersionsPage).toHaveBeenCalled());

    const creator = "0x00000000000000000000000000000000000000aa";
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(creator, "i") }));

    // The address resolves as a subject; no copy-paste round trip.
    await waitFor(() =>
      expect(mocks.accountGateway.listVersionsByCreator).toHaveBeenCalledWith(creator, 0, 100, expect.any(Object)),
    );
  });

  it("scopes story records to the person's own NFT instead of asking for a token id", async () => {
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.personGateway.listVersionEndorsements.mockResolvedValue({
      versionIndices: [2],
      endorsementCounts: [9],
      displayTokenIds: [128],
      totalVersions: 1,
      hasMore: false,
      nextOffset: 1,
    });
    mocks.personGateway.listStoryRecordsPage.mockResolvedValue({
      records: [],
      totalRecords: 0,
      hasMore: false,
      nextOffset: 0,
    });

    renderPage();
    submitQuery(personHashA);
    await waitFor(() => expect(mocks.personGateway.listVersionEndorsements).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("tab", { name: /Story records/ }));

    // The version scope resolves the NFT; there is no separate token control.
    await waitFor(() =>
      expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenCalledWith(128, 0, 100),
    );
    expect(screen.queryByTitle("search.storyRecordsQuery.tokenId")).toBeNull();
    expect(screen.getByText("Version")).toBeTruthy();
    expect(screen.getByText("#128")).toBeTruthy();
  });

  it("names the children that have been minted instead of showing bare hashes", async () => {
    const childA = `0x${"1".repeat(64)}`;
    const childB = `0x${"2".repeat(64)}`;
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.treeGateway.listChildrenPage.mockResolvedValue({
      childHashes: [childA, childB],
      childVersions: [1, 2],
      totalChildren: 2,
      hasMore: false,
      nextOffset: 2,
    });
    mocks.accountGateway.resolveMintedIdentities.mockResolvedValue({
      [`${childA}:1`]: { tokenId: 55, fullName: "Byron Lovelace", nickname: "By" },
    });

    renderPage();
    submitQuery(personHashA);
    await waitFor(() => expect(mocks.treeGateway.listPersonVersionsPage).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Children" }));

    await waitFor(() => expect(mocks.treeGateway.listChildrenPage).toHaveBeenCalled());
    await waitFor(() =>
      expect(mocks.accountGateway.resolveMintedIdentities).toHaveBeenCalledWith([
        { personHash: childA, versionIndex: 1 },
        { personHash: childB, versionIndex: 2 },
      ]),
    );

    // The minted child gets a name and its token; the unminted one stays a hash.
    expect(await screen.findByText("Byron Lovelace")).toBeTruthy();
    expect(screen.getAllByText("search.childrenQuery.childHash")).toHaveLength(1);

    // The token badge must resolve the NFT, not fall through to the person hash.
    mocks.personGateway.listStoryRecordsPage.mockResolvedValue({
      records: [],
      totalRecords: 0,
      hasMore: false,
      nextOffset: 0,
    });
    fireEvent.click(screen.getByRole("button", { name: /#55/ }));

    await waitFor(() =>
      expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenCalledWith(55, 0, 100),
    );
  });

  it("reuses the resolved hash when switching facets, without re-entering it", async () => {
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.personGateway.listVersionEndorsements.mockResolvedValue({
      versionIndices: [3, 4],
      endorsementCounts: [11, 7],
      displayTokenIds: [101, 202],
      totalVersions: 2,
      hasMore: false,
      nextOffset: 2,
    });

    renderPage();
    submitQuery(personHashB);

    await waitFor(() => expect(mocks.treeGateway.listPersonVersionsPage).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("tab", { name: /Endorsement stats/ }));

    await waitFor(() =>
      expect(mocks.personGateway.listVersionEndorsements).toHaveBeenCalledWith(personHashB, 0, 100, expect.any(Object)),
    );
    expect(await screen.findByText("#101")).toBeTruthy();
  });

  it("carries the version scope from a result row into the endorsement-sources facet", async () => {
    mocks.treeGateway.listPersonVersionsPage.mockResolvedValue(versionsPage1);
    mocks.treeGateway.listTrustedEndorsersPage.mockResolvedValue({
      accounts: ["0x00000000000000000000000000000000000000cc"],
      totalCount: 1,
      hasMore: false,
      nextOffset: 1,
    });

    renderPage();
    submitQuery(personHashA);

    await waitFor(() => expect(mocks.treeGateway.listPersonVersionsPage).toHaveBeenCalled());
    expect(await screen.findByText("v2")).toBeTruthy();

    // The row action is a plain button; the same-named tab has role="tab".
    fireEvent.click(screen.getByRole("button", { name: "Endorsement sources" }));

    await waitFor(() =>
      expect(mocks.treeGateway.listTrustedEndorsersPage).toHaveBeenCalledWith(
        personHashA,
        2,
        0,
        100,
        expect.any(Object),
      ),
    );
    expect(await screen.findByText("search.trustedEndorsersQuery.totalSources: 1")).toBeTruthy();
  });

  it("routes a numeric token id straight to the story-records facet", async () => {
    mocks.personGateway.listStoryRecordsPage.mockResolvedValue({
      records: [
        {
          title: "Journey to Luoyang",
          recordIndex: 0,
          recordType: 1,
          payloadHash: "0xrecord-1",
          content: "First record",
          timestamp: 1710000000,
        },
      ],
      totalRecords: 1,
      hasMore: false,
      nextOffset: 1,
    });

    mocks.personGateway.getNFTDetails.mockResolvedValue({
      personHash: personHashA,
      versionIndex: 2,
      version: {},
      core: {
        fullName: "Ada Lovelace",
        gender: 2,
        birthYear: 1815,
        birthMonth: 12,
        birthDay: 10,
        birthPlace: "London",
        nftPublicStory: "Wrote the first algorithm intended for a machine.",
      },
    });

    renderPage();
    submitQuery("128");

    await waitFor(() =>
      expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenCalledWith(128, 0, 100),
    );
    expect(await screen.findByText("First record")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Journey to Luoyang" })).toBeTruthy();
    const filter = screen.getByRole("searchbox", {
      name: "Filter loaded records by title or content",
    });
    fireEvent.change(filter, { target: { value: "LUOYANG" } });
    expect(screen.getByText("First record")).toBeTruthy();
    fireEvent.change(filter, { target: { value: "not in this record" } });
    expect(screen.queryByText("First record")).toBeNull();
    expect(screen.getByText("No matching loaded records")).toBeTruthy();
    fireEvent.change(filter, { target: { value: "First record" } });
    expect(screen.getByRole("heading", { name: "Journey to Luoyang" })).toBeTruthy();
    fireEvent.change(filter, { target: { value: "" } });
    expect(screen.getByText("#1")).toBeTruthy();
    expect(mocks.treeGateway.listPersonVersionsPage).not.toHaveBeenCalled();

    // The token IS the scope, so there is nothing to narrow and no scope bar.
    expect(screen.queryByText("Version")).toBeNull();
    expect(screen.queryByLabelText("search.trustedEndorsersQuery.versionIndex")).toBeNull();

    // A token id on its own is meaningless; the minted person must be named.
    expect(await screen.findByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("Female")).toBeTruthy();
    expect(screen.getByText(/London/)).toBeTruthy();
    expect(screen.getByText("Wrote the first algorithm intended for a machine.")).toBeTruthy();
  });

  it("keeps a token search usable when the NFT identity cannot be read", async () => {
    mocks.personGateway.listStoryRecordsPage.mockResolvedValue({
      records: [],
      totalRecords: 0,
      hasMore: false,
      nextOffset: 0,
    });
    mocks.personGateway.getNFTDetails.mockRejectedValue(new Error("reader down"));

    renderPage();
    submitQuery("128");

    await waitFor(() => expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenCalled());
    const badge = await screen.findByText(/familyTree.nodeDetail.tokenId/);
    expect(badge.textContent).not.toContain("#128");
    expect(screen.getByRole("heading", { name: "#128" })).toBeTruthy();
  });

  it("pages ordinary stories after the biography and returns from a short last page without skipping", async () => {
    const biography = {
      title: "",
      recordIndex: 0,
      recordType: 0,
      schemaId: STORY_BIOGRAPHY_SCHEMA_ID,
      content: "Basic archived biography",
      payloadLength: 100,
    };
    const records = [
      biography,
      ...Array.from({ length: 101 }, (_, index) => ({
        title: "",
        recordIndex: index + 1,
        recordType: 1,
        schemaId: STORY_ENVELOPE_SCHEMA_ID,
        content: `Ordinary story ${index + 1}`,
        payloadHash: `0x${index + 1}`,
        timestamp: 1710000000,
        payloadLength: 20,
      })),
    ];
    mocks.personGateway.getStoryMetadata.mockResolvedValue({
      totalRecords: records.length,
      totalPayloadLength: 2120,
      biographyPayloadLength: 100,
      recordsHead: "0xstory",
      lastUpdateTime: 1710000000,
      isSealed: false,
    });
    mocks.personGateway.listStoryRecordsPage.mockImplementation(async (_token, offset, limit) => ({
      records: records.slice(offset, offset + limit),
      totalRecords: records.length,
      nextOffset: Math.min(records.length, offset + limit),
      hasMore: offset + limit < records.length,
    }));
    renderPage();
    submitQuery("128");
    expect(await screen.findByText("Ordinary story 1")).toBeTruthy();
    expect(screen.getByText("#1")).toBeTruthy();
    expect(screen.getByText("search.storyRecordsQuery.totalRecords: 101")).toBeTruthy();
    expect(screen.queryByText("Basic archived biography")).toBeNull();
    expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenLastCalledWith(128, 1, 100);
    fireEvent.click(screen.getByRole("button", { name: "search.next" }));
    expect(await screen.findByText("Ordinary story 101")).toBeTruthy();
    expect(screen.getByText("#101")).toBeTruthy();
    expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenLastCalledWith(128, 101, 100);
    fireEvent.click(screen.getByRole("button", { name: "search.prev" }));
    expect(await screen.findByText("Ordinary story 1")).toBeTruthy();
    expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenLastCalledWith(128, 1, 100);
    expect(screen.queryByText("#0")).toBeNull();
  });

  it("shows zero ordinary records for a biography-only token", async () => {
    mocks.personGateway.getStoryMetadata.mockResolvedValue({
      totalRecords: 1,
      totalPayloadLength: 100,
      biographyPayloadLength: 100,
      recordsHead: "0xstory",
      lastUpdateTime: 1,
      isSealed: false,
    });
    mocks.personGateway.listStoryRecordsPage.mockResolvedValue({
      records: [],
      totalRecords: 1,
      hasMore: false,
      nextOffset: 1,
    });
    renderPage();
    submitQuery("128");
    expect(await screen.findByText("search.storyRecordsQuery.totalRecords: 0")).toBeTruthy();
    expect(mocks.personGateway.listStoryRecordsPage).toHaveBeenCalledWith(128, 1, 100);
    expect(screen.queryByText("#0")).toBeNull();
  });

  it("resolves a wallet address to the versions that account created", async () => {
    mocks.accountGateway.listVersionsByCreator.mockResolvedValue({
      rows: [{ personHash: personHashA, versionIndex: 4, blockNumber: 20, timestamp: 1710000000 }],
      totalCount: 1,
      hasMore: false,
      nextOffset: 1,
      truncated: false,
    });

    renderPage();
    submitQuery(walletAddress);

    await waitFor(() =>
      expect(mocks.accountGateway.listVersionsByCreator).toHaveBeenCalledWith(
        walletAddress,
        0,
        100,
        expect.any(Object),
      ),
    );
    expect(await screen.findByText("v4")).toBeTruthy();
    expect(mocks.treeGateway.listPersonVersionsPage).not.toHaveBeenCalled();

    // Bare hashes in the account lists get named too, not just children.
    await waitFor(() =>
      expect(mocks.accountGateway.resolveMintedIdentities).toHaveBeenCalledWith([
        { personHash: personHashA, versionIndex: 4 },
      ]),
    );
  });

  it("switches an address subject to the NFTs it holds", async () => {
    mocks.accountGateway.listVersionsByCreator.mockResolvedValue({
      rows: [],
      totalCount: 0,
      hasMore: false,
      nextOffset: 0,
      truncated: false,
    });
    mocks.accountGateway.listNftsByOwner.mockResolvedValue({
      rows: [{ tokenId: 128, personHash: personHashB, versionIndex: 2 }],
      totalCount: 1,
      hasMore: false,
      nextOffset: 1,
      truncated: false,
    });

    renderPage();
    submitQuery(walletAddress);
    await waitFor(() => expect(mocks.accountGateway.listVersionsByCreator).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("tab", { name: /NFTs held/ }));

    await waitFor(() =>
      expect(mocks.accountGateway.listNftsByOwner).toHaveBeenCalledWith(walletAddress, 0, 100, expect.any(Object)),
    );
    expect(await screen.findByText("NFT #128")).toBeTruthy();
  });

  it("flags a hash of the wrong length before anything is queried", async () => {
    renderPage();
    fireEvent.change(queryBox(), { target: { value: "0xabc123" } });

    expect(screen.getByText("search.validation.hashInvalid")).toBeTruthy();
    expect(screen.getByText("currently 6 digits")).toBeTruthy();
    expect(mocks.treeGateway.listPersonVersionsPage).not.toHaveBeenCalled();
  });
});
