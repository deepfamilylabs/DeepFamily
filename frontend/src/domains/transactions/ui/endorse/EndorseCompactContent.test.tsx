// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EndorseCompactModal from "./EndorseCompactContent";
import { OVERLAY_Z_INDEX } from "../../../../shared/ui";

const personHash = `0x${"ab".repeat(32)}`;

const mocks = vi.hoisted(() => ({
  address: null as string | null,
  getVersionDetails: vi.fn(),
  transactionCenterEntry: vi.fn(),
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
  useVersionTokens: () => ({
    offset: 0,
    page: { rows: [{ tokenId: "5", owner: "0xholder", cumulativeEndorsementCount: 0n }], hasMore: false },
  }),
  VersionTokenPagination: () => null,
}));

vi.mock("../../hooks/useContractClient", () => ({
  useContractClient: () => ({
    getVersionDetails: mocks.getVersionDetails,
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
    run: mocks.runEndorseFlow,
  }),
}));

vi.mock("../shared/useTransactionCenterEntry", () => ({
  useTransactionCenterEntry: (entry: any) => mocks.transactionCenterEntry(entry),
}));

function zValue(className: string) {
  // Accept both the v3 arbitrary form (z-[10040]) and the v4 bare value (z-10040).
  return Number(className.match(/z-\[?(\d+)\]?/)?.[1] ?? 0);
}

describe("EndorseCompactModal", () => {
  beforeEach(() => {
    mocks.address = null;
    mocks.getVersionDetails.mockReset();
    mocks.resetEndorseFlow.mockReset();
    mocks.runEndorseFlow.mockReset();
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

  it("waits for the user to choose and submit a quick endorsement", async () => {
    mocks.address = "0x0000000000000000000000000000000000000001";
    mocks.getVersionDetails.mockResolvedValue({ version: { addedBy: "0xcontributor" }, endorsementCount: 7 });
    render(<EndorseCompactModal isOpen onClose={vi.fn()} personHash={personHash} versionIndex={1} />);

    const picker = await screen.findByRole("combobox", { name: "Endorsement fee recipient" });
    expect((picker as HTMLSelectElement).value).toBe("0");
    expect(mocks.runEndorseFlow).not.toHaveBeenCalled();
    fireEvent.change(picker, { target: { value: "5" } });
    expect(screen.getByText("0xholder")).toBeTruthy();
    expect(mocks.runEndorseFlow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Endorse$/ }));
    expect(mocks.runEndorseFlow).toHaveBeenCalledWith(expect.objectContaining({ tokenId: 5n }));
  });
});
