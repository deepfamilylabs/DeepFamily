// @vitest-environment jsdom
import React, { forwardRef, useEffect, useRef, useImperativeHandle } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ethers } from "ethers";
import MintNFTModal from "./MintNFTModal";
import { formSectionsHidden, precedesFormSections } from "./transactionPhaseContract";
import { TransactionCenterProvider, useTransactionCenter } from "../context/TransactionCenterContext";

const personHash = `0x${"12".repeat(32)}`;
const ownerAddress = "0x00000000000000000000000000000000000000aa";

function derivedIdentity(hash = personHash) {
  return {
    identitySuiteId: 1,
    identity: {
      fullName: "Ada Lovelace",
      gender: 2,
      birthYear: 1815,
      birthMonth: 12,
      birthDay: 10,
      isBirthBC: false,
    },
    derivedSecretField: "1",
    identityCommitment: "1",
    personHash: hash,
    nameField: "2",
    suiteCommitment: "3",
    packedBirthGenderField: "4",
  };
}

const mocks = vi.hoisted(() => ({
  address: "0x00000000000000000000000000000000000000aa",
  getVersionDetails: vi.fn(),
  getVersionIdentitySuite: vi.fn(),
  endorsementOf: vi.fn(),
  contract: {} as any,
  readDeepFamilyContract: null as any,
  readSource: "reader-a",
  personGateway: {
    listVersionOptions: vi.fn(async () => ({
      versions: [] as { versionIndex: number; endorsementCount: number; latestTokenId: string; isMinted: boolean; addedBy: string; timestamp: number }[],
      totalVersions: 0,
      hasMore: false,
      nextOffset: 0,
    })),
  },
  mintRunOrThrow: vi.fn(),
  mintReset: vi.fn(),
  mintFlow: { status: "idle" } as { status: string },
  confirmTransactionPreview: null as null | ((preview: any) => Promise<boolean> | boolean),
  markVersionMinted: vi.fn(),
  onClose: vi.fn(),
  onSuccess: vi.fn(),
  onGoEndorse: vi.fn(),
  zkWorkerCall: vi.fn(),
  cryptoWorkerCall: vi.fn(),
  nodesData: {} as Record<string, any>,
  personPassphrase: "",
  computedHash: "",
  personFullName: "Ada Lovelace",
  passphrasesMatch: true,
  clearSecretInputs: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock("../../wallet", () => ({
  useWallet: () => ({
    address: mocks.address,
  }),
}));

vi.mock("../hooks/useContractClient", () => {
  const getMintTarget = (hash: string, index: number) => Promise.all([
    mocks.getVersionIdentitySuite(hash, index),
    (mocks.readDeepFamilyContract ?? mocks.contract).endorsementOf(hash, mocks.address),
  ]);
  return {
    useContractClient: () => ({
      getMintTarget,
      contract: mocks.contract,
      readDeepFamilyContract: mocks.readDeepFamilyContract,
      readSource: mocks.readSource,
    }),
  };
});

vi.mock("../../tree", () => ({
  useTreeMutations: () => ({
    refreshVersionTokens: mocks.markVersionMinted,
  }),
  useTreeGraphData: () => ({ nodesData: mocks.nodesData }),
}));

vi.mock("./mint-nft/hooks/useMintNftFlow", () => ({
  useMintNftFlow: (options?: any) => {
    mocks.confirmTransactionPreview = options?.confirmTransactionPreview ?? null;
    return {
      status: mocks.mintFlow.status,
      reset: mocks.mintReset,
      runOrThrow: mocks.mintRunOrThrow,
    };
  },
}));

vi.mock("../../../shared/workers/zkWorkerClient", () => ({
  zkWorkerCall: (...args: any[]) => mocks.zkWorkerCall(...args),
}));

vi.mock("../../../shared/workers/cryptoWorkerClient", () => ({
  cryptoWorkerCall: (...args: any[]) => mocks.cryptoWorkerCall(...args),
}));

vi.mock("../../../shared/zk/zk", () => ({
  computeMintDisclosureFields: () => ({
    packedDisclosureParams: 99n,
    disclosedNameField: 10n,
    packedDisclosedBirthGender: 11n,
    mintContextField: 12n,
  }),
  formatGroth16ProofForContract: () => ({
    circuitId: 1,
    proofEncodingId: 1,
    proofData: "0x",
  }),
}));

vi.mock("../../../shared/lib/errors", () => ({
  ARCHIVE_PREVIEW_REJECTED: "ARCHIVE_PREVIEW_REJECTED",
  getFriendlyError: (error: any) => ({
    type: error?.type || "UNKNOWN_ERROR",
    reason: error?.reason || error?.code,
    message: error?.message || "Operation failed",
    details: error?.details || error?.message || "Operation failed",
  }),
  isArchivePreviewRejected: (error: any) => error?.code === "ARCHIVE_PREVIEW_REJECTED",
  sanitizeErrorForLogging: (error: any) => error,
}));

vi.mock("../../person", () => ({
  TokenArtwork: ({ tokenId }: { tokenId: string }) => <img alt={`NFT #${tokenId}`} />,
  usePersonGateway: () => mocks.personGateway,
  PersonHashCalculator: forwardRef((props: any, ref) => {
    useImperativeHandle(ref, () => ({
      getSecretInputs: () => ({ passphrase: mocks.personPassphrase }),
      getPublicFormData: () => ({
        fullName: mocks.personFullName,
        gender: 2,
        birthYear: 1815,
        birthMonth: 12,
        birthDay: 10,
        isBirthBC: false,
      }),
      hasPassphrase: () => mocks.personPassphrase.length > 0,
      passphrasesMatch: () => mocks.passphrasesMatch,
      clearSecretInputs: () => mocks.clearSecretInputs(),
    }));

    const publishInitialForm = useRef(() => {
      props.onComputedHashChange?.(mocks.computedHash);
      props.onPublicFormChange?.({
        fullName: mocks.personFullName,
        gender: 2,
        birthYear: 1815,
        birthMonth: 12,
        birthDay: 10,
        isBirthBC: false,
        hasPassphrase: false,
      });
      // The real calculator reports this from user-controlled form state; the
      // mock injects it once to avoid parent state update loops.
    });
    useEffect(() => publishInitialForm.current(), []);

    return (
      <div
        data-testid="person-hash-calculator"
        data-compute-hash={props.computeHash ?? true}
        data-identity-suite={props.identitySuiteId}
        data-identity-role={props.identityRole}
      >
        <input
          aria-label="mint identity passphrase test input"
          onChange={(event) => {
            mocks.personPassphrase = event.currentTarget.value;
            const risk =
              mocks.personPassphrase.length === 0
                ? "empty"
                : /^[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/u.test(
                      mocks.personPassphrase,
                    )
                  ? "unicode-whitespace"
                  : "ordinary";
            props.onPassphraseChange?.(risk);
          }}
        />
      </div>
    );
  }),
}));

function mintModalElement(overrides: Partial<React.ComponentProps<typeof MintNFTModal>> = {}) {
  return (
    <MintNFTModal
      isOpen
      initialPersonHash={personHash}
      initialVersionIndex={2}
      onClose={mocks.onClose}
      onSuccess={mocks.onSuccess}
      onGoEndorse={mocks.onGoEndorse}
      {...overrides}
    />
  );
}

function renderMintModal(overrides: Partial<React.ComponentProps<typeof MintNFTModal>> = {}) {
  const result = render(mintModalElement(overrides));
  /** Re-renders with the current mock state, for phases the flow enters later. */
  return { ...result, refresh: () => result.rerender(mintModalElement(overrides)) };
}

function TransactionRecords() {
  return <output data-testid="mint-transaction-records">{JSON.stringify(useTransactionCenter()?.records)}</output>;
}

function renderMintWithRecords() {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <TransactionCenterProvider>{children}<TransactionRecords /></TransactionCenterProvider>
  );
  const result = render(mintModalElement(), { wrapper });
  return { ...result, refresh: () => result.rerender(mintModalElement()) };
}

function transactionRecords() {
  return JSON.parse(screen.getByTestId("mint-transaction-records").textContent || "[]");
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function successfulMint(tokenId = 77, transactionHash = "0xmint") {
  return { requiresEndorsement: false, tokenId, transactionHash, blockNumber: 123,
    event: null, receipt: { hash: transactionHash } };
}

async function unlock() {
  const button = await screen.findByRole("button", { name: "Unlock record" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await screen.findByRole("button", { name: "Lock" });
}

async function checkAllConsents() {
  if (!screen.queryByRole("button", { name: "Lock" })) await unlock();
  const consents = screen.getAllByRole("checkbox", { name: /^I (have reviewed|confirm)/ });
  expect(consents).toHaveLength(3);
  for (const checkbox of consents) {
    await act(async () => {
      fireEvent.click(checkbox);
    });
  }
}

/** The mint button replaces "Go Endorse" only once the target checks out. */
async function waitForMintableTarget() {
  await waitFor(() => expect(screen.getByRole("button", { name: "Mint NFT" })).toBeTruthy());
}

describe("MintNFTModal", () => {
  beforeEach(() => {
    mocks.address = ownerAddress;
    mocks.computedHash = personHash;
    mocks.getVersionDetails.mockReset();
    mocks.getVersionIdentitySuite.mockReset();
    mocks.endorsementOf.mockReset();
    mocks.personGateway.listVersionOptions.mockReset().mockResolvedValue({
      versions: [], totalVersions: 0, hasMore: false, nextOffset: 0,
    });
    mocks.contract = {
      cumulativeDisclosureMaskByPerson: vi.fn(async () => 0n),
      getAddress: async () => ownerAddress,
      runner: { provider: {
        getNetwork: async () => ({ chainId: 31337n }),
        getBlock: async () => ({ timestamp: 1770000000 }),
      } },
      endorsementOf: mocks.endorsementOf,
    };
    mocks.readDeepFamilyContract = null;
    mocks.readSource = "reader-a";
    mocks.mintRunOrThrow.mockReset();
    mocks.mintReset.mockReset();
    mocks.mintFlow = { status: "idle" };
    mocks.confirmTransactionPreview = null;
    mocks.markVersionMinted.mockReset();
    mocks.onClose.mockReset();
    mocks.onSuccess.mockReset();
    mocks.onGoEndorse.mockReset();
    mocks.zkWorkerCall.mockReset();
    mocks.cryptoWorkerCall.mockReset();
    mocks.nodesData = {};
    mocks.personPassphrase = "";
    mocks.personFullName = "Ada Lovelace";
    mocks.passphrasesMatch = true;
    mocks.clearSecretInputs.mockReset();

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
    vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    mocks.getVersionDetails.mockResolvedValue({
      latestTokenId: "0", pinnedTokenId: 0,
      version: {
        endorsementCount: 1,
        fatherHash: `0x${"34".repeat(32)}`,
        motherHash: `0x${"56".repeat(32)}`,
      },
    });
    mocks.getVersionIdentitySuite.mockResolvedValue(1);
    mocks.endorsementOf.mockResolvedValue({ versionIndex: 2n, tokenId: 0n });
    mocks.zkWorkerCall.mockImplementation((method: string) => {
      if (method === "generateMintDisclosureProof") {
        return Promise.resolve({
          proof: { pi_a: [], pi_b: [], pi_c: [] },
          publicSignals: ["1", "99", "10", "11", "12", "170", "3"],
        });
      }
      if (method === "verifyMintDisclosureProof") {
        return Promise.resolve({ ok: true });
      }
      return Promise.reject(new Error(`unexpected zk method ${method}`));
    });
    mocks.cryptoWorkerCall.mockResolvedValue(derivedIdentity());
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps the calculator mounted when Reader validation finishes, but clears it on wallet change", () => {
    const contract = mocks.contract;
    mocks.contract = null;
    const view = renderMintModal({ initialPersonHash: undefined, initialVersionIndex: undefined });
    const form = screen.getByTestId("person-hash-calculator");
    mocks.contract = contract;
    mocks.readDeepFamilyContract = contract;
    view.refresh();
    expect(screen.getByTestId("person-hash-calculator")).toBe(form);
    mocks.address = "0x00000000000000000000000000000000000000bb";
    view.refresh();
    const otherWallet = screen.getByTestId("person-hash-calculator");
    expect(otherWallet).not.toBe(form);
    mocks.readSource = "reader-b";
    view.refresh();
    expect(screen.getByTestId("person-hash-calculator")).not.toBe(otherWallet);
  });

  it("waits for the selected relation record before computing a hash preview", async () => {
    const code = deferred<number>();
    mocks.getVersionIdentitySuite.mockReturnValue(code.promise);
    renderMintModal();
    await waitFor(() => expect(mocks.getVersionIdentitySuite).toHaveBeenCalled());

    const calculator = screen.getByTestId("person-hash-calculator");
    expect(calculator.dataset.computeHash).toBe("false");
    expect(calculator.dataset.identitySuite).toBeUndefined();

    await act(async () => code.resolve(1));
    await waitFor(() => expect(calculator.dataset.identitySuite).toBe("1"));
    expect(calculator.dataset.computeHash).toBe("true");
  });

  it("keeps the user's protocol choice until a complete hash selects a relationship record", async () => {
    renderMintModal({ initialPersonHash: undefined, initialVersionIndex: undefined });
    const calculator = () => screen.getByTestId("person-hash-calculator");
    const enterHash = (value: string) =>
      act(async () => {
        fireEvent.change(screen.getByPlaceholderText("search.versionsQuery.placeholder"), {
          target: { value },
        });
      });
    expect(calculator().dataset.identityRole).toBe("person");

    await enterHash(personHash.slice(0, 20));
    expect(calculator().dataset.identityRole).toBe("person");
    expect(calculator().dataset.computeHash).toBe("true");

    await enterHash(personHash);
    expect(calculator().dataset.identityRole).toBeUndefined();
  });

  it("records the mint under the lowercase hash whatever case the target was typed in", async () => {
    const typedHash = `0x${"Ab".repeat(32)}`;
    const chainHash = typedHash.toLowerCase();
    mocks.computedHash = chainHash;
    mocks.cryptoWorkerCall.mockResolvedValue(derivedIdentity(chainHash));
    mocks.mintRunOrThrow.mockResolvedValue(successfulMint());
    renderMintModal({ initialPersonHash: typedHash });

    await waitForMintableTarget();
    await checkAllConsents();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });

    await waitFor(() => expect(mocks.markVersionMinted).toHaveBeenCalledTimes(1));
    expect(mocks.mintRunOrThrow).toHaveBeenCalledWith(expect.objectContaining({ personHash: chainHash }));
    expect(mocks.markVersionMinted).toHaveBeenCalledWith(
      expect.objectContaining({ personHash: chainHash, versionIndex: 2 }),
    );
  });

  it.each(["derive", "generate", "verify"] as const)(
    "discards a closed attempt during %s without touching the reopened calculator",
    async (stage) => {
      const identity = await mocks.cryptoWorkerCall();
      mocks.cryptoWorkerCall.mockClear();
      const gate = deferred<any>();
      const originalZk = mocks.zkWorkerCall.getMockImplementation()!;
      const method = stage === "generate" ? "generateMintDisclosureProof" : "verifyMintDisclosureProof";
      if (stage === "derive") mocks.cryptoWorkerCall.mockReturnValue(gate.promise);
      else mocks.zkWorkerCall.mockImplementation((name, ...args) => name === method ? gate.promise : originalZk(name, ...args));
      const view = renderMintModal();
      await waitForMintableTarget();
      await checkAllConsents();
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });
      await waitFor(() => stage === "derive"
        ? expect(mocks.cryptoWorkerCall).toHaveBeenCalledTimes(1)
        : expect(mocks.zkWorkerCall).toHaveBeenCalledWith(method, expect.anything(), expect.anything()));
      view.rerender(mintModalElement({ isOpen: false }));
      view.rerender(mintModalElement());
      await waitForMintableTarget();
      fireEvent.change(screen.getByLabelText("mint identity passphrase test input"), { target: { value: "new form secret" } });
      await act(async () => { gate.resolve(stage === "derive" ? identity : stage === "generate"
        ? { proof: { pi_a: [], pi_b: [], pi_c: [] }, publicSignals: ["1", "99", "10", "11", "12", "170", "3"] }
        : { ok: true }); });
      expect(mocks.clearSecretInputs).not.toHaveBeenCalled();
      expect(mocks.mintRunOrThrow).not.toHaveBeenCalled();
      expect(mocks.markVersionMinted).not.toHaveBeenCalled();
      expect(mocks.onSuccess).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByRole("group", { name: "Review before opening your wallet" })).toBeNull();
    },
  );

  it("settles only the original public receipt after ordinary close", async () => {
    const mint = deferred<any>();
    mocks.mintRunOrThrow.mockReturnValue(mint.promise);
    const view = renderMintWithRecords();
    await waitForMintableTarget();
    await checkAllConsents();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });
    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledTimes(1));
    const id = transactionRecords()[0].id;
    view.rerender(mintModalElement({ isOpen: false }));
    view.rerender(mintModalElement());
    await waitForMintableTarget();
    await act(async () => { mint.resolve(successfulMint()); });
    expect(transactionRecords()).toMatchObject([{ id, phase: "done", transactionHash: "0xmint" }]);
    expect(mocks.markVersionMinted).not.toHaveBeenCalled();
    expect(mocks.onSuccess).not.toHaveBeenCalled();
    expect(screen.queryByText("NFT Minted Successfully")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("settles a closed mint without changing the next attempt or writing its cache", async () => {
    const oldMint = deferred<any>();
    const nextMint = deferred<any>();
    mocks.mintRunOrThrow.mockReturnValueOnce(oldMint.promise).mockReturnValueOnce(nextMint.promise);
    const view = renderMintWithRecords();
    await waitForMintableTarget();
    await checkAllConsents();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });
    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledTimes(1));
    const oldId = transactionRecords()[0].id;
    mocks.mintFlow.status = "confirming";
    view.refresh();
    expect(screen.queryByRole("button", { name: "Continue in background" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    view.rerender(mintModalElement({ isOpen: false }));
    mocks.mintFlow.status = "idle";
    view.rerender(mintModalElement());
    await waitForMintableTarget();
    await checkAllConsents();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });
    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledTimes(2));
    const nextId = transactionRecords().find((record: any) => record.id !== oldId).id;
    await act(async () => { oldMint.resolve(successfulMint()); });
    expect(mocks.markVersionMinted).not.toHaveBeenCalled();
    expect(mocks.onSuccess).not.toHaveBeenCalled();
    expect(transactionRecords().find((record: any) => record.id === oldId)).toMatchObject({ phase: "done", transactionHash: "0xmint" });
    expect(transactionRecords().find((record: any) => record.id === nextId)).toMatchObject({ phase: "busy" });
    expect(screen.queryByText("NFT Minted Successfully")).toBeNull();
    await act(async () => { nextMint.resolve(successfulMint(78, "0xnext")); });
    expect(mocks.markVersionMinted).toHaveBeenCalledTimes(1);
    expect(mocks.onSuccess).toHaveBeenCalledWith(78);
    expect(transactionRecords().find((record: any) => record.id === nextId)).toMatchObject({ phase: "done", transactionHash: "0xnext" });
  });

  it("keeps a late failure out of the reopened form and preserves its original hash", async () => {
    const mint = deferred<any>();
    mocks.mintRunOrThrow.mockReturnValue(mint.promise);
    const view = renderMintWithRecords();
    await waitForMintableTarget();
    await checkAllConsents();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });
    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledTimes(1));
    view.rerender(mintModalElement({ isOpen: false }));
    view.rerender(mintModalElement());
    await waitForMintableTarget();
    await act(async () => { mint.reject(Object.assign(new Error("receipt unavailable"), { transactionHash: "0xpending" })); });
    expect(transactionRecords()).toMatchObject([{ phase: "failed", transactionHash: "0xpending" }]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.onSuccess).not.toHaveBeenCalled();
  });

  it("keeps a confirmed public receipt after ordinary close even if readback later fails", async () => {
    const mint = deferred<any>();
    mocks.mintRunOrThrow.mockReturnValue(mint.promise);
    const view = renderMintWithRecords();
    await waitForMintableTarget();
    await checkAllConsents();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });
    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledTimes(1));
    view.rerender(mintModalElement({ isOpen: false }));
    view.rerender(mintModalElement());
    await waitForMintableTarget();
    await act(async () => { mint.reject(Object.assign(new Error("readback unavailable"), {
      transactionHash: "0xconfirmed", transactionConfirmed: true, verificationFailure: "read",
    })); });
    expect(transactionRecords()).toMatchObject([{ phase: "done", transactionHash: "0xconfirmed" }]);
    expect(mocks.markVersionMinted).not.toHaveBeenCalled();
    expect(mocks.onSuccess).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tracks the public receipt after leaving the page and changing wallets without local writes", async () => {
    const mint = deferred<any>();
    mocks.mintRunOrThrow.mockReturnValue(mint.promise);
    const view = renderMintWithRecords();
    await waitForMintableTarget();
    await checkAllConsents();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });
    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledTimes(1));
    mocks.mintFlow.status = "confirming";
    view.refresh();
    expect(screen.queryByRole("button", { name: "Continue in background" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    view.rerender(<></>);
    mocks.address = "0x00000000000000000000000000000000000000bb";
    view.rerender(<></>);
    await act(async () => { mint.resolve(successfulMint()); });
    expect(transactionRecords()).toMatchObject([{ phase: "done", transactionHash: "0xmint" }]);
    expect(mocks.markVersionMinted).not.toHaveBeenCalled();
    expect(mocks.onSuccess).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "read", title: "Transaction Confirmed; Details Unavailable",
      message: "The mint transaction is confirmed. Refresh the page to load its details." },
    { kind: "mismatch", title: "Transaction Confirmed; Data Verification Failed",
      message: "The retrieved data did not pass verification. Check the transaction details." },
    { kind: undefined, title: "Transaction Confirmed; Data Verification Failed",
      message: "The retrieved data did not pass verification. Check the transaction details." },
  ])("distinguishes a confirmed mint's $kind error and retains its hash", async ({ kind, title, message }) => {
    mocks.mintRunOrThrow.mockRejectedValue(Object.assign(new Error("readback unavailable"), {
      transactionConfirmed: true, transactionHash: "0xconfirmed", verificationFailure: kind,
    }));
    renderMintWithRecords();
    await waitForMintableTarget();
    await checkAllConsents();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mint NFT" })); });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(title);
    expect(alert.textContent).toContain(message);
    expect(alert.textContent).not.toContain("NFT Minting Failed");
    expect(alert.textContent).toContain("0xconfirmed");
    expect(transactionRecords()).toMatchObject([{ phase: "failed", transactionHash: "0xconfirmed", error: { message } }]);
    expect(mocks.markVersionMinted).not.toHaveBeenCalled();
    expect(mocks.onSuccess).not.toHaveBeenCalled();
  });

  it("waits for the endorsed version before finishing automatic preselection", async () => {
    const endorsement = deferred<{ versionIndex: bigint; tokenId: bigint }>();
    mocks.endorsementOf.mockReturnValue(endorsement.promise);
    mocks.personGateway.listVersionOptions.mockResolvedValue({ versions: [{ versionIndex: 1, endorsementCount: 2, latestTokenId: "0", isMinted: false, addedBy: ownerAddress, timestamp: 1 }, { versionIndex: 2, endorsementCount: 1, latestTokenId: "0", isMinted: false, addedBy: ownerAddress, timestamp: 2 }], totalVersions: 2, hasMore: false, nextOffset: 0 });
    renderMintModal({ initialVersionIndex: undefined });
    await waitFor(() => expect(mocks.personGateway.listVersionOptions).toHaveBeenCalled());
    expect(mocks.getVersionDetails).not.toHaveBeenCalled();
    await act(async () => { endorsement.resolve({ versionIndex: 2n, tokenId: 0n }); });
    await waitForMintableTarget();
    expect(mocks.getVersionIdentitySuite).toHaveBeenCalledWith(personHash, 2);
  });

  it.each([
    ["BOM name", "\ufeff", true],
    ["Unicode whitespace only", "\u0085\u3000", false],
  ])("uses protocol name validity for the mint button (%s)", async (_label, fullName, valid) => {
    mocks.personFullName = fullName;
    renderMintModal();
    await waitForMintableTarget();
    if (valid) await checkAllConsents();
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Mint NFT" }) as HTMLButtonElement).disabled).toBe(
        !valid,
      ),
    );
  });

  it("keeps previously disclosed fields private until the user selects them again", async () => {
    mocks.contract.cumulativeDisclosureMaskByPerson.mockResolvedValue(5n);
    renderMintModal();
    await waitForMintableTarget();
    await unlock();

    const checked = (name: string) =>
      (screen.getByRole("checkbox", { name }) as HTMLInputElement).checked;
    expect(screen.getAllByText("Already public")).toHaveLength(2);
    expect(checked("Full name")).toBe(false);
    expect(checked("Birth year")).toBe(false);
    expect(screen.getByText("Proof only. No identity fields shown.")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Birth place" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Birth place" }), {
      target: { value: "绍兴" },
    });
    expect(screen.getByText(/Self-reported information published now.*Birth place/)).toBeTruthy();
    expect(screen.getByText(/Newly disclosed identity fields.*None/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Publish all filled fields" }));
    expect(checked("Birth place")).toBe(true);
    expect(checked("Death year")).toBe(false);
    expect(checked("Death place")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Previously disclosed only" }));
    expect(checked("Full name")).toBe(true);
    expect(checked("Birth year")).toBe(true);
    expect(checked("Birth month")).toBe(false);
    expect(checked("Birth place")).toBe(false);
    await checkAllConsents();
    fireEvent.change(screen.getByLabelText("Nickname (optional)"), {
      target: { value: "Public alias" },
    });
    expect(screen.getByText("Public alias")).toBeTruthy();
    expect(screen.queryByText("P")).toBeNull();
    expect(checked("I confirm the person is 18 years or older.")).toBe(false);
    expect((screen.getByRole("button", { name: "Mint NFT" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.click(screen.getByRole("button", { name: "Lock" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText("Public alias")).toBeNull();
    await unlock();
    expect(checked("Full name")).toBe(false);
    expect((screen.getByLabelText("Nickname (optional)") as HTMLInputElement).value).toBe("");
    expect(mocks.contract.cumulativeDisclosureMaskByPerson).toHaveBeenCalledTimes(2);
  });

  it("blocks a non-leap day until the user corrects or hides the year", async () => {
    renderMintModal();
    await waitForMintableTarget();
    await unlock();
    for (const [name, value] of [
      ["Death year", "1900"],
      ["Death month", "2"],
      ["Death day", "29"],
    ]) {
      fireEvent.click(screen.getByRole("checkbox", { name }));
      fireEvent.change(screen.getByRole("spinbutton", { name }), { target: { value } });
    }
    expect(await screen.findByText("Check the date.")).toBeTruthy();
    await checkAllConsents();
    const mint = screen.getByRole("button", { name: "Mint NFT" }) as HTMLButtonElement;
    expect(mint.disabled).toBe(true);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Death year" }), {
      target: { value: "2000" },
    });
    await waitFor(() => expect(screen.queryByText("Check the date.")).toBeNull());
    fireEvent.change(screen.getByRole("spinbutton", { name: "Death year" }), {
      target: { value: "1900" },
    });
    expect(await screen.findByText("Check the date.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Death year" }));
    await waitFor(() => expect(screen.queryByText("Check the date.")).toBeNull());
    await checkAllConsents();
    expect(mint.disabled).toBe(false);
  });

  it("uses only the current disclosure choice to rank the name, nickname and number in the preview", async () => {
    mocks.contract.cumulativeDisclosureMaskByPerson.mockResolvedValue(1n);
    renderMintModal();
    await waitForMintableTarget();
    await unlock();
    const preview = screen.getByText("Public NFT preview").closest("section")!;
    const title = () => preview.querySelector("bdi")?.textContent;
    const nickname = screen.getByLabelText("Nickname (optional)");
    const fullName = screen.getByRole("checkbox", { name: "Full name" });
    expect(title()).toBe("#…");
    fireEvent.change(nickname, { target: { value: "A." } });
    expect(title()).toBe("A.");
    expect(preview.textContent).not.toContain("Ada Lovelace");
    fireEvent.click(fullName);
    expect(title()).toBe("Ada Lovelace");
    expect(preview.textContent).toContain("A.");
    fireEvent.click(fullName);
    expect(title()).toBe("A.");
    expect(preview.textContent).not.toContain("Ada Lovelace");
    fireEvent.change(nickname, { target: { value: "" } });
    expect(title()).toBe("#…");
  });

  it("previews the exact NFT description and keeps the full public biography available", async () => {
    renderMintModal();
    await waitForMintableTarget();
    await unlock();
    const biography = screen.getByRole("checkbox", { name: "Publish a biography" });
    fireEvent.click(biography);
    const input = screen.getByLabelText("Public biography");
    const story = "海".repeat(170) + "🌳";
    fireEvent.change(input, { target: { value: story } });
    const preview = screen.getByText("Public NFT preview").closest("section")!;
    expect(preview.querySelector("details p")?.textContent).toBe(story);
    const excerpt = screen.getByText("NFT description").nextElementSibling;
    expect(excerpt?.textContent).toBe("海".repeat(169) + "…");
    fireEvent.change(input, { target: { value: "  短传记  " } });
    expect(excerpt?.textContent).toBe("  短传记  ");
    expect(preview.querySelector("details")).toBeNull();
    fireEvent.click(biography);
    expect(screen.queryByText("NFT description")).toBeNull();
    expect(preview.textContent).not.toContain("短传记");
  });

  it("excludes hidden drafts from the public preview and wallet request", async () => {
    mocks.personPassphrase = "secret-phrase";
    mocks.mintRunOrThrow.mockResolvedValue(successfulMint());
    renderMintModal();
    await waitForMintableTarget();
    await unlock();
    const birthplace = screen.getByRole("checkbox", { name: "Birth place" });
    const biography = screen.getByRole("checkbox", { name: "Publish a biography" });
    fireEvent.click(birthplace);
    fireEvent.click(biography);
    fireEvent.change(screen.getByPlaceholderText("e.g. Shaoxing, Zhejiang"), { target: { value: "Private town" } });
    fireEvent.change(screen.getByPlaceholderText("Enter a brief life story summary..."), { target: { value: "Private story" } });
    fireEvent.click(birthplace);
    fireEvent.click(biography);
    await checkAllConsents();

    const preview = screen.getByText("Public NFT preview").closest("section");
    expect(preview?.textContent).toContain("#…");
    expect(preview?.textContent).not.toMatch(/Ada Lovelace|1815|Private town|Private story|secret-phrase/);
    fireEvent.click(screen.getByRole("button", { name: "Mint NFT" }));
    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledOnce());
    const request = mocks.mintRunOrThrow.mock.calls[0][0];
    expect(request).toMatchObject({
      profile: {
        nickname: "", disclosureMask: 0,
        identity: { fullName: "", gender: 0, birthYear: 0, birthMonth: 0, birthDay: 0, isBirthBC: false },
        supplement: { birthPlace: "", deathPlace: "", deathYear: 0, deathMonth: 0, deathDay: 0, isDeathBC: false },
      },
      avatar: "0x", story: "", storyTitle: "",
    });
    const text = JSON.stringify(request, (_key, value) => typeof value === "bigint" ? String(value) : value);
    expect(text).not.toMatch(/Ada Lovelace|Private town|Private story|secret-phrase/);
  });

  it("keeps the record locked after a mismatched identity or unavailable disclosure history", async () => {
    mocks.computedHash = `0x${"ab".repeat(32)}`;
    renderMintModal();
    await waitForMintableTarget();
    fireEvent.click(screen.getByRole("button", { name: "Unlock record" }));
    expect((await screen.findByRole("alert")).textContent).toContain("do not match");
    expect(mocks.contract.cumulativeDisclosureMaskByPerson).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox")).toBeNull();
    cleanup();

    mocks.computedHash = personHash;
    mocks.contract.cumulativeDisclosureMaskByPerson.mockRejectedValueOnce(new Error("read failed"));
    renderMintModal();
    await waitForMintableTarget();
    fireEvent.click(screen.getByRole("button", { name: "Unlock record" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not read disclosure history");
    expect(screen.queryByRole("checkbox")).toBeNull();
    await unlock();
    expect(screen.getByText("Public NFT preview")).toBeTruthy();
  });

  it("ignores an old history response when the mint dialog has been reopened", async () => {
    const oldHistory = deferred<bigint>();
    mocks.contract.cumulativeDisclosureMaskByPerson.mockReturnValueOnce(oldHistory.promise);
    const view = renderMintModal();
    await waitForMintableTarget();
    fireEvent.click(screen.getByRole("button", { name: "Unlock record" }));
    await screen.findByRole("button", { name: "Reading disclosure history…" });
    view.rerender(mintModalElement({ isOpen: false }));
    view.rerender(mintModalElement());
    await waitForMintableTarget();
    await act(async () => { oldHistory.resolve(31n); });
    expect(screen.queryByRole("checkbox")).toBeNull();
    await unlock();
    expect(screen.queryByText("Already public")).toBeNull();
  });

  it("mints without a biography title and patches tree state on success", async () => {
    mocks.mintRunOrThrow.mockResolvedValue({
      tokenId: "77",
      transactionHash: "0xmint",
      blockNumber: 123,
      event: {
        personHash,
        tokenId: "77",
        owner: ownerAddress,
        versionIndex: 2,
        disclosureMask: 33,
        timestamp: 456,
      },
      receipt: { hash: "0xmint" },
    });

    renderMintModal();

    await waitForMintableTarget();
    await unlock();
    for (const name of ["Full name", "Birth place", "Publish a biography"]) {
      fireEvent.click(screen.getByRole("checkbox", { name }));
    }
    expect(screen.queryByLabelText("Biography title (optional)")).toBeNull();

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText("e.g. Shaoxing, Zhejiang"), {
        target: { value: "London" },
      });
      fireEvent.change(screen.getByLabelText("Nickname (optional)"), {
        target: { value: "A." },
      });
      fireEvent.change(screen.getByPlaceholderText("Enter a brief life story summary..."), {
        target: { value: "  A public life story  " },
      });
    });
    await checkAllConsents();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Mint NFT/i }));
    });

    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledTimes(1));
    expect(mocks.mintRunOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        personHash,
        versionIndex: 2,
        selfSuiteId: 1,
        // The modal offers no title field, so the record's title stays empty.
        storyTitle: "",
        story: "  A public life story  ",
        profile: expect.objectContaining({
          nickname: "A.",
          disclosureMask: 33,
          identity: expect.objectContaining({ fullName: "Ada Lovelace", birthYear: 0 }),
          supplement: expect.objectContaining({ birthPlace: "London" }),
        }),
      }),
    );
    expect(mocks.mintRunOrThrow.mock.calls[0][0].profile.supplement).not.toHaveProperty(
      "storyTitle",
    );
    expect(mocks.markVersionMinted).toHaveBeenCalledTimes(1);
    expect(mocks.markVersionMinted).toHaveBeenCalledWith({
      personHash,
      versionIndex: 2,
      tokenId: "77",
      receipt: { hash: "0xmint" },
    });
    expect(mocks.onSuccess).toHaveBeenCalledWith("77");
    expect(screen.getByRole("img", { name: "NFT #77" })).toBeTruthy();
    // The passphrase must be gone before the wallet wait, not merely by the end.
    expect(mocks.clearSecretInputs).toHaveBeenCalledTimes(1);
    expect(mocks.clearSecretInputs.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.mintRunOrThrow.mock.invocationCallOrder[0],
    );
    expect(await screen.findByText("NFT Minted Successfully")).toBeTruthy();
    expect(formSectionsHidden()).toBe(true);
  });

  it("keeps minting disabled until every consent is checked, whatever the passphrase", async () => {
    renderMintModal();

    await waitForMintableTarget();
    const mintButton = () => screen.getByRole("button", { name: /Mint NFT/i }) as HTMLButtonElement;
    expect(mintButton().disabled).toBe(true);

    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.change(screen.getByLabelText("mint identity passphrase test input"), {
      target: { value: "\u0085\u3000" },
    });
    await unlock();
    expect(screen.getAllByRole("checkbox")).toHaveLength(14);

    await checkAllConsents();
    expect(mintButton().disabled).toBe(false);
    expect(mocks.mintRunOrThrow).not.toHaveBeenCalled();
  });

  it("reads the endorsement from the app's RPC rather than the wallet's cached state", async () => {
    // Straight after endorsing, the wallet provider can still answer from the
    // block before it; the dedicated RPC reader already sees the endorsement.
    mocks.endorsementOf.mockResolvedValue({ versionIndex: 0n, tokenId: 0n });
    const readEndorsed = vi.fn().mockResolvedValue({ versionIndex: 2n, tokenId: 0n });
    mocks.readDeepFamilyContract = { endorsementOf: readEndorsed };

    renderMintModal();

    await waitForMintableTarget();
    expect(readEndorsed).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Go Endorse/i })).toBeNull();
  });

  it("refuses malformed Unicode before running the mint flow", async () => {
    mocks.personPassphrase = "family\ud800motto";

    renderMintModal();

    await waitForMintableTarget();
    fireEvent.click(screen.getByRole("button", { name: "Unlock record" }));
    await screen.findByRole("alert");
    expect(screen.getAllByText(/malformed Unicode/).length).toBeGreaterThan(0);
    expect(mocks.mintRunOrThrow).not.toHaveBeenCalled();
    expect(mocks.onSuccess).not.toHaveBeenCalled();
  });

  it("shows a friendly error when the mint flow fails", async () => {
    mocks.mintRunOrThrow.mockRejectedValue(new Error("mint reverted"));

    renderMintModal();

    await waitForMintableTarget();
    await checkAllConsents();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Mint NFT/i }));
    });

    await waitFor(() => expect(mocks.mintRunOrThrow).toHaveBeenCalledTimes(1));
    expect(mocks.onSuccess).not.toHaveBeenCalled();
    expect(mocks.markVersionMinted).not.toHaveBeenCalled();
    const alert = await screen.findByRole("alert");
    expect(screen.getAllByText("mint reverted").length).toBeGreaterThan(0);
    // A failure is a result like success: it owns the view, and the alert takes focus.
    expect(formSectionsHidden()).toBe(true);
    expect(document.activeElement).toBe(alert);

    // "Back to edit" brings the form back, without the error — and must not
    // resubmit it. In a browser the click's default action runs after React has
    // re-rendered, so a <button> reused in place as the submit button submits.
    const backToEdit = await screen.findByRole("button", { name: /Back to edit/i });
    await act(async () => {
      fireEvent.click(backToEdit);
    });
    expect(backToEdit.isConnected).toBe(false);
    expect(formSectionsHidden()).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops the chosen version when the hash is cleared", async () => {
    renderMintModal();
    await waitForMintableTarget();

    await act(async () => {
      // The placeholder here carries no fallback, so the mocked t() yields the key.
      fireEvent.change(screen.getByPlaceholderText("search.versionsQuery.placeholder"), {
        target: { value: "" },
      });
    });

    // A version decided for the previous hash must not linger as a bare choice.
    const picker = await screen.findByRole("button", { name: /Select a version/ });
    expect(picker.hasAttribute("disabled")).toBe(true);
  });

  describe("what the modal shows in each phase", () => {
    const preview = {
      canonicalPayload: "0x00",
      payloadHash: "0xhash",
      payloadBytes: 1,
      segmentCount: 1,
      estimated: true as const,
      estimatedGas: 100n,
      gasLimit: 120n,
      estimatedFee: 200n,
      maximumFee: 240n,
      nativeSymbol: "ETH",
    };

    it("shares its spine with adding a version, minus what minting does not do", async () => {
      renderMintModal();
      await waitForMintableTarget();
      await act(async () => {
        void mocks.confirmTransactionPreview?.(preview);
      });

      const labels = Array.from(document.querySelectorAll("ol li")).map(
        (li) => li.querySelector("div")?.nextElementSibling?.firstElementChild?.textContent ?? "",
      );
      // Minting publishes plain text, so it has no envelope to encrypt; every
      // other step is work both flows do and must present the same way.
      expect(labels).toEqual([
        "Derive identity material",
        "Generate zero-knowledge proof",
        "Confirm the transaction",
        "Waiting for on-chain confirmation",
      ]);
    });

    it("waits on the user at the confirm step rather than looking busy", async () => {
      renderMintModal();
      await waitForMintableTarget();
      await act(async () => {
        void mocks.confirmTransactionPreview?.(preview);
      });
      // A spinner here would claim the flow is working when it is the user's
      // turn, which reads as a step already under way.
      const marks = Array.from(document.querySelectorAll("ol li")).map(
        (li) =>
          li
            .querySelector("svg")
            ?.getAttribute("class")
            ?.match(/lucide-([a-z-]+)/)?.[1] ?? "dot",
      );
      const confirmIndex = marks.length - 2;
      expect(marks[confirmIndex]).toBe("arrow-right");
      expect(marks.slice(0, confirmIndex).every((mark) => mark === "check")).toBe(true);
      expect(marks[marks.length - 1]).toBe("dot");
    });

    it("keeps the form on screen while it is the user's turn", async () => {
      renderMintModal();
      await waitForMintableTarget();

      expect(formSectionsHidden()).toBe(false);
    });

    it("hides the form and shows progress while the flow is busy", async () => {
      mocks.mintFlow.status = "submitting";

      renderMintModal();
      // Submitting with no proof step under way means the gas estimate that
      // produces the preview: the confirm row, not yet the user's turn.
      const progress = await screen.findByRole("status", {
        name: "Transactions: Confirm the transaction",
      });
      expect(screen.getByText("Estimating the transaction fee…")).toBeTruthy();

      expect(formSectionsHidden()).toBe(true);
      expect(precedesFormSections(progress)).toBe(true);
    });

    it("hides the form and focuses the frozen package while it awaits a decision", async () => {
      renderMintModal();
      await waitForMintableTarget();

      // The flow asks the controller to confirm; that is what raises the panel,
      // mid-submission and long after the dialog took focus on open.
      await act(async () => {
        void mocks.confirmTransactionPreview?.(preview);
      });

      const panel = screen.getByRole("group", { name: "Review before opening your wallet" });

      expect(formSectionsHidden()).toBe(true);
      expect(document.activeElement).toBe(panel);
      expect(precedesFormSections(panel)).toBe(true);
      expect(screen.getByRole("button", { name: /Continue to Wallet/i })).toBeTruthy();
    });
  });

  it("opens the endorsement handoff when the target version is not endorsed", async () => {
    mocks.endorsementOf.mockResolvedValue({ versionIndex: 1n, tokenId: 0n });

    renderMintModal();

    await waitFor(() => expect(screen.getByRole("button", { name: "Go Endorse" })).toBeTruthy());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Go Endorse" }));
    });

    expect(screen.getByText("Endorsement Required")).toBeTruthy();

    await act(async () => {
      const endorseButtons = screen.getAllByRole("button", { name: "Go Endorse" });
      fireEvent.click(endorseButtons[endorseButtons.length - 1]);
    });

    expect(mocks.onGoEndorse).toHaveBeenCalledWith(personHash, 2);
    expect(mocks.mintRunOrThrow).not.toHaveBeenCalled();
  });
});
