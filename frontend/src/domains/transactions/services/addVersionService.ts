import type { ContractReceipt } from "../../../shared/clients/transactionTypes";
import type { WalletDraft } from "../../../shared/clients/walletDraft";
import { ethers } from "ethers";
import {
  computeVersionHash,
  unpackSubmitterAndSelfSuiteId,
} from "@deepfamily/protocol-core";
import type { ProofEnvelope } from "../../../shared/zk/zk";
import { wrapIdentityCommitmentAsPersonHash } from "../../../shared/zk/zk";
import {
  createDeepFamilyInterface,
} from "../../../shared/clients/contractFactory";
import { parseReceiptEvents } from "../api/txGateway";
import { normalizeChainError } from "@deepfamily/chain-client";

import {
  estimateTransactionGas,
  type TransactionGasPreview,
} from "./archiveTransaction";

export type AddVersionPublicSignals = {
  identityCommitment: bigint;
  fatherIdentityCommitment: bigint;
  motherIdentityCommitment: bigint;
  submitterAndSelfSuiteId: bigint;
};

export type AddVersionResult = {
  hash: string;
  index: number;
  rewardAmount: number;
  transactionHash: string;
  blockNumber: number;
  receipt?: ContractReceipt;
  events: {
    PersonHashZKVerified: {
      personHash: string;
      prover: string;
    } | null;
    PersonVersionAdded: {
      personHash: string;
      versionIndex: number;
      addedBy: string;
      timestamp: number;
      fatherHash: string;
      fatherVersionIndex: number;
      motherHash: string;
      motherVersionIndex: number;
    } | null;
    TokenRewardDistributed: {
      miner: string;
      personHash: string;
      versionIndex: number;
      reward: string;
    } | null;
  };
};

export type AddVersionTransactionPreview = TransactionGasPreview;

export type ExecuteAddVersionFlowParams = {
  submitContract: any;
  preflightContract: any;
  contractAddress?: string | null;
  draft: WalletDraft;
  proof: ProofEnvelope;
  publicSignals: AddVersionPublicSignals;
  fatherVersionIndex: number;
  motherVersionIndex: number;
  isDev?: boolean;
  onTransactionSubmitted?: (txHash: string) => void;
  onTransactionConfirmed?: (txHash: string, receipt: ContractReceipt) => void;
  onWalletRequest?: () => void;
  reconcileTransactionHash?: string | null;
  getTransactionReceipt?: (txHash: string) => Promise<ContractReceipt | null>;
  confirmTransactionPreview?: (preview: AddVersionTransactionPreview) => boolean | Promise<boolean>;
};

const makeValidationError = (reason: string) => {
  const error = new Error(reason);
  (error as any).reason = reason;
  return normalizeChainError(error, { category: "validation" });
};

const makeReconciliationError = (message: string, code: string, terminal = false): Error =>
  normalizeChainError(Object.assign(new Error(message), {
    reason: code,
    humanMessage: message,
    __dfDecodedReason: code,
    code,
    transactionReconciliationFinal: terminal,
  }), { operation: "confirm" });

const sameHex = (left: unknown, right: unknown): boolean =>
  typeof left === "string" &&
  typeof right === "string" &&
  left.toLowerCase() === right.toLowerCase();

const readTotalVersions = async (
  preflightContract: any,
  personHash: string,
): Promise<number | null> => {
  const personVersionsCountFn = preflightContract?.personVersionsCount;
  if (typeof personVersionsCountFn === "function") {
    return Number(await personVersionsCountFn(personHash));
  }

  const listPersonVersionsFn = preflightContract?.listPersonVersions;
  if (typeof listPersonVersionsFn !== "function") return null;
  const out = await listPersonVersionsFn(personHash, 0, 0);
  return Number(out?.totalVersions ?? out?.[1] ?? 0);
};

function parseAddVersionReceipt(input: {
  receipt: ContractReceipt;
  transactionHash: string;
  contractAddress?: string | null;
}): AddVersionResult {
  const { receipt, transactionHash, contractAddress } = input;
  const events: AddVersionResult["events"] = {
    PersonHashZKVerified: null,
    PersonVersionAdded: null,
    TokenRewardDistributed: null,
  };

  let personHash = "unknown";
  let versionIndex = 0;
  let rewardAmount = 0;
  const eventInterface = createDeepFamilyInterface();

  for (const parsedEvent of parseReceiptEvents(receipt, eventInterface, contractAddress)) {
    switch (parsedEvent.name) {
      case "PersonHashZKVerified":
        events.PersonHashZKVerified = {
          personHash: parsedEvent.args.personHash,
          prover: parsedEvent.args.prover,
        };
        break;
      case "PersonVersionAdded":
        personHash = parsedEvent.args.personHash;
        versionIndex = Number(parsedEvent.args.versionIndex);
        events.PersonVersionAdded = {
          personHash,
          versionIndex,
          addedBy: parsedEvent.args.addedBy,
          timestamp: Number(parsedEvent.args.timestamp),
          fatherHash: parsedEvent.args.fatherHash,
          fatherVersionIndex: Number(parsedEvent.args.fatherVersionIndex),
          motherHash: parsedEvent.args.motherHash,
          motherVersionIndex: Number(parsedEvent.args.motherVersionIndex),
        };
        break;
      case "TokenRewardDistributed":
        events.TokenRewardDistributed = {
          miner: parsedEvent.args.miner,
          personHash: parsedEvent.args.personHash,
          versionIndex: Number(parsedEvent.args.versionIndex),
          reward: parsedEvent.args.reward.toString(),
        };
        rewardAmount = Number(parsedEvent.args.reward) / Math.pow(10, 18);
        break;
    }
  }

  return {
    hash: personHash,
    index: versionIndex,
    rewardAmount,
    transactionHash,
    blockNumber: Number(receipt.blockNumber),
    receipt,
    events,
  };
}

function assertReconciledAddVersion(input: {
  receipt: ContractReceipt;
  result: AddVersionResult;
  transactionHash: string;
  expectedPersonHash: string;
  expectedFatherHash: string;
  expectedMotherHash: string;
  expectedSubmitter: string;
  fatherVersionIndex: number;
  motherVersionIndex: number;
}): void {
  const receiptHash = input.receipt?.hash ?? input.receipt?.transactionHash;
  if (Number(input.receipt?.status) !== 1) {
    throw makeReconciliationError(
      "The submitted Add Version transaction reverted",
      "CALL_EXCEPTION",
      true,
    );
  }
  if (!receiptHash || !sameHex(receiptHash, input.transactionHash)) {
    throw makeReconciliationError(
      "The receipt hash does not match the submitted Add Version transaction",
      "TRANSACTION_RECONCILIATION_MISMATCH",
      true,
    );
  }

  const version = input.result.events.PersonVersionAdded;
  const matches =
    version !== null &&
    sameHex(version.personHash, input.expectedPersonHash) &&
    sameHex(version.fatherHash, input.expectedFatherHash) &&
    sameHex(version.motherHash, input.expectedMotherHash) &&
    version.fatherVersionIndex === input.fatherVersionIndex &&
    version.motherVersionIndex === input.motherVersionIndex &&
    sameHex(version.addedBy, input.expectedSubmitter) &&
    Number.isSafeInteger(version.versionIndex) && version.versionIndex > 0;

  if (!matches) {
    throw makeReconciliationError(
      "The submitted transaction receipt does not match the frozen Add Version package",
      "TRANSACTION_RECONCILIATION_MISMATCH",
      true,
    );
  }
}

export async function executeAddVersionFlow({
  submitContract,
  preflightContract,
  contractAddress,
  draft,
  proof,
  publicSignals,
  fatherVersionIndex,
  motherVersionIndex,
  isDev = false,
  onTransactionSubmitted,
  onTransactionConfirmed,
  onWalletRequest,
  reconcileTransactionHash,
  getTransactionReceipt,
  confirmTransactionPreview,
}: ExecuteAddVersionFlowParams): Promise<AddVersionResult> {
  const addPersonArgs = [
    proof,
    publicSignals,
    fatherVersionIndex,
    motherVersionIndex,
  ] as const;
  const expectedTransactionData = createDeepFamilyInterface().encodeFunctionData(
    "addPersonVersion",
    addPersonArgs,
  );

  const expectedPersonHash = wrapIdentityCommitmentAsPersonHash(publicSignals.identityCommitment);
  const expectedFatherHash =
    publicSignals.fatherIdentityCommitment === 0n
      ? ethers.ZeroHash
      : wrapIdentityCommitmentAsPersonHash(publicSignals.fatherIdentityCommitment);
  const expectedMotherHash =
    publicSignals.motherIdentityCommitment === 0n
      ? ethers.ZeroHash
      : wrapIdentityCommitmentAsPersonHash(publicSignals.motherIdentityCommitment);
  const packedSubmitter = unpackSubmitterAndSelfSuiteId(publicSignals.submitterAndSelfSuiteId);
  const expectedSubmitter = ethers.getAddress(draft.account);

  if (
    ethers.getAddress(packedSubmitter.submitter) !== expectedSubmitter
  ) {
    throw makeValidationError("CallerMismatch");
  }
  if (
    expectedFatherHash === expectedPersonHash ||
    expectedMotherHash === expectedPersonHash ||
    (expectedFatherHash !== ethers.ZeroHash && expectedFatherHash === expectedMotherHash)
  ) {
    throw makeValidationError("InvalidParentHash");
  }

  if (expectedFatherHash === ethers.ZeroHash && fatherVersionIndex !== 0) {
    throw makeValidationError("InvalidParentHash");
  }

  if (expectedMotherHash === ethers.ZeroHash && motherVersionIndex !== 0) {
    throw makeValidationError("InvalidParentHash");
  }

  const versionHash = computeVersionHash({
    personHash: expectedPersonHash,
    fatherHash: expectedFatherHash,
    fatherVersionIndex,
    motherHash: expectedMotherHash,
    motherVersionIndex,
  });

  // A hash recorded from this exact frozen package is the only safe basis for
  // reconciliation. Never treat versionExists as proof that our transaction
  // succeeded: another account may have submitted the same public content.
  if (reconcileTransactionHash) {
    if (!getTransactionReceipt) {
      throw makeReconciliationError(
        "A receipt provider is required to reconcile the submitted Add Version transaction",
        "TRANSACTION_RECEIPT_READER_UNAVAILABLE",
      );
    }
    const receipt = await getTransactionReceipt(reconcileTransactionHash);
    if (!receipt) {
      throw makeReconciliationError(
        "The submitted Add Version transaction is still pending",
        "TRANSACTION_RECEIPT_PENDING",
      );
    }
    const result = parseAddVersionReceipt({
      receipt,
      transactionHash: reconcileTransactionHash,
      contractAddress,
    });
    assertReconciledAddVersion({
      receipt,
      result,
      transactionHash: reconcileTransactionHash,
      expectedPersonHash,
      expectedFatherHash,
      expectedMotherHash,
      expectedSubmitter,
      fatherVersionIndex,
      motherVersionIndex,
    });
    onTransactionConfirmed?.(result.transactionHash, receipt);
    return result;
  }

  const verifierRegistryFn = preflightContract?.verifierRegistry;
  if (typeof verifierRegistryFn === "function") {
    const verifierAddress = await verifierRegistryFn(0, proof.circuitId);
    if (!verifierAddress || verifierAddress === ethers.ZeroAddress) {
      throw makeValidationError("VerifierRouteNotSet");
    }
  }

  if (expectedFatherHash !== ethers.ZeroHash && fatherVersionIndex > 0) {
    const fatherTotalVersions = await readTotalVersions(preflightContract, expectedFatherHash);
    if (fatherTotalVersions !== null && fatherVersionIndex > fatherTotalVersions) {
      throw makeValidationError("InvalidFatherVersionIndex");
    }
  }

  if (expectedMotherHash !== ethers.ZeroHash && motherVersionIndex > 0) {
    const motherTotalVersions = await readTotalVersions(preflightContract, expectedMotherHash);
    if (motherTotalVersions !== null && motherVersionIndex > motherTotalVersions) {
      throw makeValidationError("InvalidMotherVersionIndex");
    }
  }

  const versionExistsFn = preflightContract?.versionExists;
  if (typeof versionExistsFn === "function") {
    try {
      const exists = await versionExistsFn(expectedPersonHash, versionHash);
      if (exists) {
        const duplicateError = new Error("DuplicateVersion");
        (duplicateError as any).reason = "DuplicateVersion";
        (duplicateError as any).__dfDecodedReason = "DuplicateVersion";
        throw duplicateError;
      }
    } catch (preflightError: any) {
      if ((preflightError as any)?.reason === "DuplicateVersion") {
        throw preflightError;
      }
      if (isDev) {
        console.debug(
          "[addVersionService] duplicate preflight failed; continuing with submit",
          preflightError,
        );
      }
    }
  }

  const gasDetails = await estimateTransactionGas({
    contractMethod: submitContract.addPersonVersion,
    args: addPersonArgs,
    provider: submitContract.runner?.provider ?? submitContract.runner,
    calldata: expectedTransactionData,
    kind: "Version",
  });

  if (confirmTransactionPreview) {
    const approved = await confirmTransactionPreview(gasDetails);
    if (!approved) {
      throw Object.assign(new Error("Add Version submission cancelled before wallet request"), {
        reason: "Add Version submission cancelled before wallet request",
        code: "ADD_VERSION_PREVIEW_REJECTED",
      });
    }
  }

  let finalTransaction: { receipt: ContractReceipt; transactionHash: string };
  try {
    finalTransaction = await draft.submit<ContractReceipt>({
      provider: submitContract.runner?.provider ?? submitContract.runner,
      send: async () => {
        onWalletRequest?.();
        const transaction = await submitContract.addPersonVersion(
          ...addPersonArgs,
          { chainId: draft.chainId, ...(gasDetails.gasLimit ? { gasLimit: gasDetails.gasLimit } : {}) },
        );
        if (
          transaction.chainId != null && BigInt(transaction.chainId) !== draft.chainId
        ) {
          throw Object.assign(
            makeReconciliationError(
              "The wallet submitted the Add Version transaction on a different chain",
              "ADD_VERSION_SCOPE_CHANGED",
              true,
            ),
            { transactionHash: transaction.hash },
          );
        }
        return transaction;
      },
      expected: { to: contractAddress,
        data: expectedTransactionData, value: 0n },
      onSubmitted: onTransactionSubmitted,
    });
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "TRANSACTION_REPLACEMENT_CANCELLED" || code === "TRANSACTION_REPLACEMENT_MISMATCH" || code === "TRANSACTION_RECEIPT_MISMATCH") {
      Object.assign(error as Error, { transactionReconciliationFinal: true });
    }
    throw error;
  }
  const result = parseAddVersionReceipt({
    receipt: finalTransaction.receipt,
    transactionHash: finalTransaction.transactionHash,
    contractAddress,
  });
  assertReconciledAddVersion({
    receipt: finalTransaction.receipt,
    result,
    transactionHash: finalTransaction.transactionHash,
    expectedPersonHash,
    expectedFatherHash,
    expectedMotherHash,
    expectedSubmitter,
    fatherVersionIndex,
    motherVersionIndex,
  });
  onTransactionConfirmed?.(result.transactionHash, finalTransaction.receipt);
  return result;
}
