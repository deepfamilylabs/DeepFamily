import { computeVersionHash, packSubmitterAndSelfSuiteId } from "@deepfamily/protocol-core";
import { ethers } from "ethers";
import { describe, expect, it, vi } from "vitest";
import {
  createDeepFamilyInterface,
} from "../../../shared/clients/contractFactory";
import { wrapIdentityCommitmentAsPersonHash } from "../../../shared/zk/zk";
import { executeAddVersionFlow, type AddVersionPublicSignals } from "./addVersionService";
import { contractFeeReplacement } from "../test-helpers/contractReplacement";
import { captureWalletDraft } from "../../../shared/clients/walletDraft";
import { passiveWalletRpc } from "../../../shared/clients/test-helpers/walletRpc";

const CONTRACT = "0x0000000000000000000000000000000000000abc";
const SUBMITTER = "0x00000000000000000000000000000000000000aa";
const VERIFIER = "0x0000000000000000000000000000000000000def";

function testDraft(chainId = 31337n, onReadAccounts?: () => void) {
  const read = passiveWalletRpc(() => ({ account: SUBMITTER, chainId }));
  const signer = { getAddress: async () => SUBMITTER, provider: { send: (method: string) => {
    if (method === "eth_accounts") onReadAccounts?.();
    return read(method);
  } } } as unknown as ethers.Signer;
  return captureWalletDraft({ signer, chainId, account: SUBMITTER, isCurrent: () => true });
}

const proof = { circuitId: 1, proofEncodingId: 1, proofData: "0x1234" } as const;

const rootSignals = (submitter = SUBMITTER, selfSuiteId = 1): AddVersionPublicSignals => ({
  identityCommitment: 11n,
  fatherIdentityCommitment: 0n,
  motherIdentityCommitment: 0n,
  submitterAndSelfSuiteId: packSubmitterAndSelfSuiteId(submitter, selfSuiteId),
});

const parentedSignals = (): AddVersionPublicSignals => ({
  identityCommitment: 11n,
  fatherIdentityCommitment: 22n,
  motherIdentityCommitment: 33n,
  submitterAndSelfSuiteId: packSubmitterAndSelfSuiteId(SUBMITTER, 1),
});

const receiptFor = (args: any[], hash = "0xtxhash") => {
  const [, signals, fatherVersionIndex, motherVersionIndex] = args;
  const iface = createDeepFamilyInterface();
  const personHash = wrapIdentityCommitmentAsPersonHash(signals.identityCommitment);
  const fatherHash =
    signals.fatherIdentityCommitment === 0n
      ? ethers.ZeroHash
      : wrapIdentityCommitmentAsPersonHash(signals.fatherIdentityCommitment);
  const motherHash =
    signals.motherIdentityCommitment === 0n
      ? ethers.ZeroHash
      : wrapIdentityCommitmentAsPersonHash(signals.motherIdentityCommitment);
  return {
    hash,
    status: 1,
    blockNumber: 55,
    logs: [
      {
        address: CONTRACT,
        ...iface.encodeEventLog(iface.getEvent("PersonVersionAdded")!, [
          personHash,
          1n,
          SUBMITTER,
          123n,
          fatherHash,
          fatherVersionIndex,
          motherHash,
          motherVersionIndex,
        ]),
      },
    ],
  };
};
const submitMethod = (receipt?: any) =>
  Object.assign(
    vi.fn(async (...args: any[]) => ({ replaceableTransaction() { return this; },
      hash: "0xtxhash",
      wait: vi.fn(async () => receipt ?? receiptFor(args)),
    })),
    { estimateGas: vi.fn(async () => 1000n), staticCall: vi.fn(async () => undefined) },
  );

const preflightContract = (overrides: Record<string, unknown> = {}) => ({
  versionExists: vi.fn(async () => false),
  verifierRegistry: vi.fn(async () => VERIFIER),
  personVersionsCount: vi.fn(async () => 2n),
  ...overrides,
});

describe("addVersionService fresh-v1 flow", () => {
  it("discovers a fee replacement through the real ethers contract response", async () => {
    const signals = rootSignals();
    const eventInterface = createDeepFamilyInterface();
    const tracked = contractFeeReplacement({eventInterface,
      receipt: receiptFor([proof, signals, 0, 0]), from: SUBMITTER, to: CONTRACT,
      data: eventInterface.encodeFunctionData("addPersonVersion", [proof, signals, 0, 0])});
    const submit = submitMethod();
    submit.mockResolvedValueOnce(tracked.transaction as never);
    const result = await executeAddVersionFlow({
      submitContract: {
        runner: {provider: {
          getBlockNumber: async () => 12,
          getNetwork: async () => ({chainId: 31337n}),
          getBlock: async () => ({gasLimit: 30_000_000n}),
          getFeeData: async () => ({gasPrice: 1n}),
        }},
        addPersonVersion: submit,
      },
      preflightContract: preflightContract(), contractAddress: CONTRACT, draft: testDraft(),
      proof, publicSignals: signals, fatherVersionIndex: 0, motherVersionIndex: 0,
    });
    expect(tracked.wasScanned()).toBe(true);
    expect(result.transactionHash).toBe(tracked.transactionHash);
    expect(submit).toHaveBeenCalledOnce();
  }, 1500);

  it("rejects a a repeated relationship before wallet submission", async () => {
    const signals = rootSignals();
    const preflight = preflightContract({ versionExists: vi.fn(async () => true) });
    const submit = submitMethod();

    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflight,
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: signals,
        fatherVersionIndex: 0,
        motherVersionIndex: 0,
      }),
    ).rejects.toMatchObject({ reason: "DuplicateVersion" });

    const personHash = wrapIdentityCommitmentAsPersonHash(signals.identityCommitment);
    const expectedVersionHash = computeVersionHash({
      personHash,
      fatherHash: ethers.ZeroHash,
      fatherVersionIndex: 0,
      motherHash: ethers.ZeroHash,
      motherVersionIndex: 0,
    });
    expect(preflight.versionExists).toHaveBeenCalledWith(personHash, expectedVersionHash);
    expect(submit).not.toHaveBeenCalled();
  });

  it("fails closed when circuitId has no PersonRelation verifier route", async () => {
    const submit = submitMethod();
    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflightContract({
          verifierRegistry: vi.fn(async () => ethers.ZeroAddress),
        }),
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: rootSignals(),
        fatherVersionIndex: 0,
        motherVersionIndex: 0,
      }),
    ).rejects.toMatchObject({ reason: "VerifierRouteNotSet" });
    expect(submit).not.toHaveBeenCalled();
  });

  it("rejects packed submitter or self-suite values with a different caller or invalid suite", async () => {
    const base = {
      submitContract: {
        runner: {
          provider: { getBlockNumber: async () => 12,
            getNetwork: async () => ({ chainId: 31337n }),
            getBlock: async () => ({ gasLimit: 30000000n }),
            getFeeData: async () => ({ gasPrice: 1n }),
          },
        },
        addPersonVersion: submitMethod(),
      },
      preflightContract: preflightContract(),
      contractAddress: CONTRACT,
      proof,
      fatherVersionIndex: 0,
      motherVersionIndex: 0,
    };

    await expect(
      executeAddVersionFlow({
        ...base,
        draft: testDraft(),
        publicSignals: rootSignals("0x00000000000000000000000000000000000000BB"),
      }),
    ).rejects.toMatchObject({ reason: "CallerMismatch" });

    await expect(
      executeAddVersionFlow({
        ...base,
        draft: testDraft(),
        publicSignals: { ...rootSignals(), submitterAndSelfSuiteId: BigInt(SUBMITTER) },
      }),
    ).rejects.toMatchObject({ code: "ZERO_IDENTITY_SUITE" });
  });

  it("rejects parent indices without commitments and out-of-range referenced versions", async () => {
    const submit = submitMethod();
    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflightContract(),
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: rootSignals(),
        fatherVersionIndex: 1,
        motherVersionIndex: 0,
      }),
    ).rejects.toMatchObject({ reason: "InvalidParentHash" });

    const count = vi.fn(async () => 0n);
    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflightContract({ personVersionsCount: count }),
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: parentedSignals(),
        fatherVersionIndex: 1,
        motherVersionIndex: 1,
      }),
    ).rejects.toMatchObject({ reason: "InvalidFatherVersionIndex" });
    expect(submit).not.toHaveBeenCalled();
  });

  it("reconciles a known submitted transaction before duplicate preflight or resubmission", async () => {
    const signals = rootSignals();
    const personHash = wrapIdentityCommitmentAsPersonHash(signals.identityCommitment);
    const eventInterface = createDeepFamilyInterface();
    const added = eventInterface.getEvent("PersonVersionAdded")!;
    const transactionHash = `0x${"aa".repeat(32)}`;
    const addedLog = eventInterface.encodeEventLog(added, [
      personHash,
      1n,
      SUBMITTER,
      123n,
      ethers.ZeroHash,
      0n,
      ethers.ZeroHash,
      0n,
    ]);
    const receipt = {
      hash: transactionHash,
      status: 1,
      blockNumber: 55,
      logs: [
        { address: CONTRACT, topics: addedLog.topics, data: addedLog.data },
      ],
    };
    const getTransactionReceipt = vi.fn(async () => receipt);
    const submit = submitMethod();
    submit.mockResolvedValueOnce({ replaceableTransaction() { return this; },
      hash: transactionHash,
      wait: vi.fn(async () => {
        throw new Error("RPC timeout while waiting for receipt");
      }),
    });
    const versionExists = vi.fn(async () => false);
    const preflight = preflightContract({ versionExists });
    const onTransactionSubmitted = vi.fn();

    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflight,
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: signals,
        fatherVersionIndex: 0,
        motherVersionIndex: 0,
        onTransactionSubmitted,
      }),
    ).rejects.toThrow("RPC timeout while waiting for receipt");
    expect(onTransactionSubmitted).toHaveBeenCalledWith(transactionHash);

    // Simulate the exact race that must not trigger a duplicate resubmission:
    // by retry time the immutable version now exists, but only our recorded tx
    // hash is accepted as evidence that this submission succeeded.
    versionExists.mockResolvedValue(true);

    const result = await executeAddVersionFlow({
      submitContract: {
        runner: {
          provider: { getBlockNumber: async () => 12,
            getNetwork: async () => ({ chainId: 31337n }),
            getBlock: async () => ({ gasLimit: 30000000n }),
            getFeeData: async () => ({ gasPrice: 1n }),
          },
        },
        addPersonVersion: submit,
      },
      preflightContract: preflight,
      contractAddress: CONTRACT,
      draft: testDraft(),
      proof,
      publicSignals: signals,
      fatherVersionIndex: 0,
      motherVersionIndex: 0,
      reconcileTransactionHash: transactionHash,
      getTransactionReceipt,
    });

    expect(getTransactionReceipt).toHaveBeenCalledWith(transactionHash);
    expect(preflight.verifierRegistry).toHaveBeenCalledTimes(1);
    expect(preflight.versionExists).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      hash: personHash,
      index: 1,
      transactionHash,
      events: {
        PersonVersionAdded: { addedBy: ethers.getAddress(SUBMITTER) },
      },
    });
  });

  it("never treats another transaction's duplicate version as success while its own hash is pending", async () => {
    const submit = submitMethod();
    const versionExists = vi.fn(async () => true);
    const getTransactionReceipt = vi.fn(async () => null);
    const transactionHash = `0x${"bb".repeat(32)}`;

    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflightContract({ versionExists }),
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: rootSignals(),
        fatherVersionIndex: 0,
        motherVersionIndex: 0,
        reconcileTransactionHash: transactionHash,
        getTransactionReceipt,
      }),
    ).rejects.toMatchObject({ code: "TRANSACTION_RECEIPT_PENDING" });

    expect(getTransactionReceipt).toHaveBeenCalledWith(transactionHash);
    expect(versionExists).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("rejects a receipt returned for any hash other than the exact submitted transaction", async () => {
    const submit = submitMethod();
    const transactionHash = `0x${"bb".repeat(32)}`;

    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflightContract({ versionExists: vi.fn(async () => true) }),
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: rootSignals(),
        fatherVersionIndex: 0,
        motherVersionIndex: 0,
        reconcileTransactionHash: transactionHash,
        getTransactionReceipt: async () => ({
          hash: `0x${"bc".repeat(32)}`,
          status: 1,
          blockNumber: 55,
          logs: [],
        }),
      }),
    ).rejects.toMatchObject({
      code: "TRANSACTION_RECONCILIATION_MISMATCH",
      transactionReconciliationFinal: true,
    });

    expect(submit).not.toHaveBeenCalled();
  });

  it("fails terminally when the exact submitted transaction receipt reverted", async () => {
    const submit = submitMethod();
    const versionExists = vi.fn(async () => true);
    const transactionHash = `0x${"cc".repeat(32)}`;

    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflightContract({ versionExists }),
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: rootSignals(),
        fatherVersionIndex: 0,
        motherVersionIndex: 0,
        reconcileTransactionHash: transactionHash,
        getTransactionReceipt: async () => ({
          hash: transactionHash,
          status: 0,
          blockNumber: 55,
          logs: [],
        }),
      }),
    ).rejects.toMatchObject({ code: "CALL_EXCEPTION", transactionReconciliationFinal: true });

    expect(versionExists).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("continues when the duplicate preflight RPC is unavailable and submits only the v1 ABI tuple", async () => {
    const submit = submitMethod();
    const signals = rootSignals();
    const result = await executeAddVersionFlow({
      submitContract: {
        runner: {
          provider: { getBlockNumber: async () => 12,
            getNetwork: async () => ({ chainId: 31337n }),
            getBlock: async () => ({ gasLimit: 30000000n }),
            getFeeData: async () => ({ gasPrice: 1n }),
          },
        },
        addPersonVersion: submit,
      },
      preflightContract: preflightContract({
        versionExists: vi.fn(async () => {
          throw new Error("rpc unavailable");
        }),
      }),
      contractAddress: CONTRACT,
      draft: testDraft(),
      proof,
      publicSignals: signals,
      fatherVersionIndex: 0,
      motherVersionIndex: 0,
    });

    expect(submit).toHaveBeenCalledWith(proof, signals, 0, 0, {
      chainId: 31337n,
      gasLimit: 1200n,
    });
    expect(result.transactionHash).toBe("0xtxhash");
  });

  it("awaits an gas preview after estimation and before wallet submission", async () => {
    const order: string[] = [];
    const submit = submitMethod();
    submit.estimateGas.mockImplementation(async () => {
      order.push("estimate");
      return 1_000n;
    });
    submit.mockImplementation(async (...args: any[]) => {
      order.push("send");
      return { replaceableTransaction() { return this; },
        hash: "0xtxhash",
        wait: vi.fn(async () => receiptFor(args, "0xtxhash")),
      };
    });
    const confirmTransactionPreview = vi.fn(async (preview) => {
      order.push("confirm");
      expect(submit).not.toHaveBeenCalled();
      expect(preview).toMatchObject({
        estimatedGas: 1_000n,
        gasLimit: 1_200n,
        estimated: true,
      });
      return true;
    });
    const assertWalletScope = vi.fn(async () => {
      order.push("scope");
      expect(submit).not.toHaveBeenCalled();
    });

    await executeAddVersionFlow({
      submitContract: {
        runner: {
          provider: { getBlockNumber: async () => 12,
            getNetwork: async () => ({ chainId: 31337n }),
            getBlock: async () => ({ gasLimit: 30000000n }),
            getFeeData: async () => ({ gasPrice: 1n }),
          },
        },
        addPersonVersion: submit,
      },
      preflightContract: preflightContract(),
      contractAddress: CONTRACT,
      draft: testDraft(31337n, assertWalletScope),
      proof,
      publicSignals: rootSignals(),
      fatherVersionIndex: 0,
      motherVersionIndex: 0,
      confirmTransactionPreview,
    });

    expect(order).toEqual(["estimate", "confirm", "scope", "send"]);
    expect(confirmTransactionPreview).toHaveBeenCalledTimes(1);
    expect(assertWalletScope).toHaveBeenCalledTimes(1);
  });

  it("records the hash but rejects a wallet response from a different chain", async () => {
    const wait = vi.fn(async () => ({ blockNumber: 55, logs: [] }));
    const submit = submitMethod();
    submit.mockResolvedValueOnce({ replaceableTransaction() { return this; }, hash: "0xwrongchain", chainId: 72n, wait } as any);
    const onTransactionSubmitted = vi.fn();

    await expect(
      executeAddVersionFlow({
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: submit,
        },
        preflightContract: preflightContract(),
        contractAddress: CONTRACT,
        draft: testDraft(71n),
        proof,
        publicSignals: rootSignals(),
        fatherVersionIndex: 0,
        motherVersionIndex: 0,
        onTransactionSubmitted,
      }),
    ).rejects.toMatchObject({
      code: "ADD_VERSION_SCOPE_CHANGED",
      transactionReconciliationFinal: true,
      transactionHash: "0xwrongchain",
    });

    expect(onTransactionSubmitted).toHaveBeenCalledWith("0xwrongchain");
    expect(wait).not.toHaveBeenCalled();
  });

  it("accepts an exact repriced replacement and records its final hash", async () => {
    const signals = rootSignals();
    const replacementHash = `0x${"22".repeat(32)}`;
    const originalHash = `0x${"11".repeat(32)}`;
    const expectedData = createDeepFamilyInterface().encodeFunctionData("addPersonVersion", [
      proof,
      signals,
      0,
      0,
    ]);
    const replacement = { replaceableTransaction() { return this; },
      hash: replacementHash,
      nonce: 1,
      to: CONTRACT,
      from: SUBMITTER,
      data: expectedData,
      value: 0n,
      chainId: 71n,
      wait: vi.fn(),
    };
    const replacementReceipt = {
      ...receiptFor([proof, signals, 0, 0], replacementHash),
      hash: replacementHash,
      status: 1,
      blockNumber: 56,
    };
    const replacementError = Object.assign(new Error("repriced"), {
      code: "TRANSACTION_REPLACED",
      cancelled: false,
      reason: "repriced",
      replacement,
      receipt: replacementReceipt,
    });
    const submit = submitMethod();
    submit.mockResolvedValueOnce({ replaceableTransaction() { return this; },
      hash: originalHash,
      nonce: 1,
      chainId: 71n,
      wait: vi.fn(async () => {
        throw replacementError;
      }),
    } as any);
    const onTransactionSubmitted = vi.fn();

    const result = await executeAddVersionFlow({
      submitContract: {
        runner: {
          provider: { getBlockNumber: async () => 12,
            getNetwork: async () => ({ chainId: 31337n }),
            getBlock: async () => ({ gasLimit: 30000000n }),
            getFeeData: async () => ({ gasPrice: 1n }),
          },
        },
        addPersonVersion: submit,
      },
      preflightContract: preflightContract(),
      contractAddress: CONTRACT,
      draft: testDraft(71n),
      proof,
      publicSignals: signals,
      fatherVersionIndex: 0,
      motherVersionIndex: 0,
      onTransactionSubmitted,
    });

    expect(onTransactionSubmitted.mock.calls.map(([hash]) => hash)).toEqual([
      originalHash,
      replacementHash,
    ]);
    expect(result.transactionHash).toBe(replacementHash);
    expect(replacement.wait).not.toHaveBeenCalled();
  });

  it("terminates a cancelled or calldata-changing nonce replacement", async () => {
    const signals = rootSignals();
    const originalHash = `0x${"33".repeat(32)}`;
    const makeSubmit = (replacementError: Error) => {
      const submit = submitMethod();
      submit.mockResolvedValueOnce({ replaceableTransaction() { return this; },
        hash: originalHash,
        chainId: 71n,
        wait: vi.fn(async () => {
          throw replacementError;
        }),
      } as any);
      return submit;
    };
    const base = {
      preflightContract: preflightContract(),
      contractAddress: CONTRACT,
      draft: testDraft(71n),
      proof,
      publicSignals: signals,
      fatherVersionIndex: 0,
      motherVersionIndex: 0,
    };

    const cancelled = Object.assign(new Error("cancelled"), {
      code: "TRANSACTION_REPLACED",
      cancelled: true,
      reason: "cancelled",
      replacement: {
        hash: `0x${"44".repeat(32)}`,
        to: SUBMITTER,
        from: SUBMITTER,
        data: "0x",
        value: 0n,
        chainId: 71n,
      },
    });
    await expect(
      executeAddVersionFlow({
        ...base,
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: makeSubmit(cancelled),
        },
      }),
    ).rejects.toMatchObject({
      code: "TRANSACTION_REPLACEMENT_CANCELLED",
      transactionReconciliationFinal: true,
    });

    const changed = Object.assign(new Error("replaced"), {
      code: "TRANSACTION_REPLACED",
      cancelled: false,
      reason: "repriced",
      replacement: {
        hash: `0x${"55".repeat(32)}`,
        to: CONTRACT,
        from: SUBMITTER,
        data: "0x1234",
        value: 0n,
        chainId: 71n,
      },
    });
    await expect(
      executeAddVersionFlow({
        ...base,
        submitContract: {
          runner: {
            provider: { getBlockNumber: async () => 12,
              getNetwork: async () => ({ chainId: 31337n }),
              getBlock: async () => ({ gasLimit: 30000000n }),
              getFeeData: async () => ({ gasPrice: 1n }),
            },
          },
          addPersonVersion: makeSubmit(changed),
        },
      }),
    ).rejects.toMatchObject({
      code: "TRANSACTION_REPLACEMENT_MISMATCH",
      transactionReconciliationFinal: true,
    });
  });

  it("rejects failed estimation despite successful staticCall before preview or signature", async () => {
    const submit = submitMethod();
    submit.estimateGas.mockRejectedValue(new Error("RPC estimate unavailable"));
    const confirmTransactionPreview = vi.fn(async () => true);
    await expect(
      executeAddVersionFlow({
        submitContract: { addPersonVersion: submit },
        preflightContract: preflightContract(),
        contractAddress: CONTRACT,
        draft: testDraft(),
        proof,
        publicSignals: rootSignals(),
        fatherVersionIndex: 0,
        motherVersionIndex: 0,
        confirmTransactionPreview,
      }),
    ).rejects.toThrow(/estimation failed/i);
    expect(submit).not.toHaveBeenCalled();
    expect(confirmTransactionPreview).not.toHaveBeenCalled();
  });

  it("parses the registered relationship and reward from the receipt", async () => {
    const signals = parentedSignals();
    const personHash = wrapIdentityCommitmentAsPersonHash(signals.identityCommitment);
    const fatherHash = wrapIdentityCommitmentAsPersonHash(signals.fatherIdentityCommitment);
    const motherHash = wrapIdentityCommitmentAsPersonHash(signals.motherIdentityCommitment);
    const eventInterface = createDeepFamilyInterface();
    const verified = eventInterface.getEvent("PersonHashZKVerified")!;
    const added = eventInterface.getEvent("PersonVersionAdded")!;
    const rewarded = eventInterface.getEvent("TokenRewardDistributed")!;
    const encodedLogs = [
      { address: CONTRACT, ...eventInterface.encodeEventLog(verified, [personHash, SUBMITTER]) },
      {
        address: CONTRACT,
        ...eventInterface.encodeEventLog(added, [
          personHash,
          2n,
          SUBMITTER,
          123n,
          fatherHash,
          1n,
          motherHash,
          1n,
        ]),
      },
      {
        address: CONTRACT,
        ...eventInterface.encodeEventLog(rewarded, [
          SUBMITTER,
          personHash,
          2n,
          1_000_000_000_000_000_000n,
        ]),
      },
    ];
    const receipt = {
      hash: "0xtxhash",
      status: 1,
      blockNumber: 55,
      logs: encodedLogs.map((log) => ({
        address: log.address,
        topics: log.topics,
        data: log.data,
      })),
    };
    const submit = submitMethod(receipt);
    const onTransactionSubmitted = vi.fn();

    const result = await executeAddVersionFlow({
      submitContract: {
        runner: {
          provider: { getBlockNumber: async () => 12,
            getNetwork: async () => ({ chainId: 31337n }),
            getBlock: async () => ({ gasLimit: 30000000n }),
            getFeeData: async () => ({ gasPrice: 1n }),
          },
        },
        addPersonVersion: submit,
      },
      preflightContract: preflightContract(),
      contractAddress: CONTRACT,
      draft: testDraft(),
      proof,
      publicSignals: signals,
      fatherVersionIndex: 1,
      motherVersionIndex: 1,
      onTransactionSubmitted,
    });

    expect(onTransactionSubmitted).toHaveBeenCalledWith("0xtxhash");
    expect(submit).toHaveBeenCalledWith(proof, signals, 1, 1, {
      chainId: 31337n,
      gasLimit: 1200n,
    });
    expect(result).toMatchObject({
      hash: personHash,
      index: 2,
      rewardAmount: 1,
      events: {
        PersonVersionAdded: {
          personHash,
          versionIndex: 2,
          fatherHash,
          motherHash,
        },
      },
    });
  });
});
