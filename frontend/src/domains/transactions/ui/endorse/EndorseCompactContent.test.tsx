// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionCenterProvider, useTransactionCenter } from "../../context/TransactionCenterContext";
import EndorseCompactModal from "./EndorseCompactContent";
import { OVERLAY_Z_INDEX } from "../../../../shared/ui";

const personHash = `0x${"ab".repeat(32)}`;

const mocks = vi.hoisted(() => ({
  address: null as string | null,
  getVersionDetails: vi.fn(),
  contract: {
    runner: {},
    deepFamilyToken: async () => "0xtoken",
    protocolEndorsementFeeBps: async () => 500n,
    endorsementOf: async () => ({ versionIndex: 0n, tokenId: 0n }),
  },
  resetEndorseFlow: vi.fn(),
  runEndorseFlow: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock("../../../wallet", () => ({
  useWallet: () => ({
    address: mocks.address,
  }),
}));

vi.mock("../../../person", () => ({
  TokenThumbnail: ({ tokenId }: { tokenId: string }) => <img alt={`NFT #${tokenId}`} />,
  useVersionTokens: () => ({
    offset: 0,
    page: { rows: [{ tokenId: "5", owner: "0xholder", cumulativeEndorsementCount: 0n }], hasMore: false },
  }),
  VersionTokenPagination: () => null,
}));

vi.mock("../../hooks/useContractClient", () => {
  const getEndorseTarget = (hash: string, index: number) => Promise.all([
    mocks.getVersionDetails(hash, index),
    mocks.contract?.endorsementOf(),
  ]);
  return {
    useContractClient: () => ({ getEndorseTarget, contract: mocks.contract }),
  };
});

vi.mock("../../../../shared/clients/contractFactory", () => ({
  createDeepTokenContract: () => ({
    recentReward: async () => 0n,
    balanceOf: async () => 0n,
    decimals: async () => 18,
    symbol: async () => "DEEP",
  }),
}));

vi.mock("./hooks/useEndorseFlow", () => ({
  useEndorseFlow: () => ({
    status: "idle",
    result: null,
    error: null,
    stepMessage: null,
    tracking: { state: "none" },
    reset: mocks.resetEndorseFlow,
    runOrThrow: mocks.runEndorseFlow,
  }),
}));

function TransactionStatus() {
  const center = useTransactionCenter()!;
  const [record] = center.records;
  return (
    <output data-testid="transaction">
      {[center.pendingCount, center.records.length, record?.phase, record?.transactionHash].join("/")}
    </output>
  );
}

function zValue(className: string) {
  // Accept both the v3 arbitrary form (z-[10040]) and the v4 bare value (z-10040).
  return Number(className.match(/z-\[?(\d+)\]?/)?.[1] ?? 0);
}

describe("EndorseCompactModal", () => {
  beforeEach(() => {
    mocks.address = null;
    mocks.getVersionDetails.mockReset();
    mocks.resetEndorseFlow.mockReset();
    mocks.runEndorseFlow.mockReset().mockResolvedValue({ alreadyEndorsed: true, endorsedTokenId: "5" });
    mocks.getVersionDetails.mockResolvedValue(null);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(
      (callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders above app modals when opened from another modal", () => {
    render(
      <EndorseCompactModal
        isOpen
        onClose={vi.fn()}
        personHash={personHash}
        versionIndex={1}
        versionData={{ fullName: "Ada Lovelace", endorsementCount: 7 }}
      />,
    );

    const modalLayer = screen.getByRole("dialog", { name: "Endorse Version" }).parentElement;

    expect(modalLayer?.className).toContain(OVERLAY_Z_INDEX.nestedModal);
    expect(zValue(OVERLAY_Z_INDEX.nestedModal)).toBeGreaterThan(zValue(OVERLAY_Z_INDEX.appModal));
  });

  it.each(["done", "failed"])("settles the original entry as %s after closing", async (phase) => {
    mocks.address = "0x0000000000000000000000000000000000000001";
    mocks.getVersionDetails.mockResolvedValue({ version: { endorsementCount: 1 } });
    let complete!: () => void;
    const transactionHash = `0x${"11".repeat(32)}`;
    mocks.runEndorseFlow.mockReturnValue(new Promise((resolve, reject) => {
      complete = () => phase === "done"
        ? resolve({ alreadyEndorsed: false, transactionHash })
        : reject(new Error("Confirmation failed"));
    }));
    const onSuccess = vi.fn();
    const app = (open: boolean) => (
      <TransactionCenterProvider>
        <TransactionStatus />
        {open && (
          <EndorseCompactModal
            isOpen onClose={vi.fn()} onSuccess={onSuccess} personHash={personHash} versionIndex={1}
          />
        )}
      </TransactionCenterProvider>
    );
    const { rerender } = render(app(true));
    await screen.findByRole("combobox", { name: "Endorsement fee recipient" });
    fireEvent.click(screen.getByRole("button", { name: /^Endorse$/ }));
    rerender(app(false));
    expect(screen.getByTestId("transaction").textContent).toBe("1/1/busy/");
    await act(async () => complete());
    expect(screen.getByTestId("transaction").textContent).toBe(
      `0/1/${phase}/${phase === "done" ? transactionHash : ""}`,
    );
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("waits for the user to choose and submit a quick endorsement", async () => {
    mocks.address = "0x0000000000000000000000000000000000000001";
    mocks.getVersionDetails.mockResolvedValue({ version: { addedBy: "0xcontributor", endorsementCount: 7 } });
    render(<EndorseCompactModal isOpen onClose={vi.fn()} personHash={personHash} versionIndex={1} />);

    const picker = await screen.findByRole("combobox", { name: "Endorsement fee recipient" });
    expect((picker as HTMLSelectElement).value).toBe("0");
    expect(mocks.runEndorseFlow).not.toHaveBeenCalled();
    fireEvent.change(picker, { target: { value: "5" } });
    expect(screen.getByText("0xholder")).toBeTruthy();
    expect(mocks.runEndorseFlow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Endorse$/ }));
    expect(mocks.runEndorseFlow).toHaveBeenCalledWith(expect.objectContaining({ tokenId: 5n, quotedFee: 0n }));
  });
});
