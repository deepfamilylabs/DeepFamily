import { readArchiveBlob } from "@deepfamily/protocol-core";
import { type Contract, id, isError, keccak256, type Provider, type ContractTransactionResponse, type TransactionReceipt } from "ethers";
import { runChainRead, normalizeChainError, withConfirmedTransaction } from "@deepfamily/chain-client";
import type { WalletDraft } from "../../../shared/clients/walletDraft";
import { createPrivateLetterContract } from "../../../shared/clients/privateLetterClient";
import { getEventScanConfig } from "../../../shared/config/env";
import { createIdentityAuthorizationContract } from "./shieldedIdentityAuthorizationChain";

import type { ProvenPrivateLetter } from "../../../shared/workers/shieldedAssetWorkerTypes";
export type { ProvenPrivateLetter } from "../../../shared/workers/shieldedAssetWorkerTypes";
export type PrivateLetterChainRecord = {
  messageId: string; recipientBinding: string;
  registeredAt: string; deadline: string; ciphertextHash: string; ciphertext: Uint8Array;
  transactionHash: string;
};
/** Public values needed to reconcile one original message without its proof or ciphertext. */
export type ExpectedPrivateLetterRegistration = {
  messageId: string;
  recipientBinding: string;
  deadline: string;
  ciphertextHash: string;
};
export type PrivateLetterCheckResult =
  | { state: "pending" }
  | { state: "confirmed" | "failed"; transactionHash: string };

function compareLetterEvent(
  contract: Contract,
  address: string,
  log: TransactionReceipt["logs"][number],
  expected: ExpectedPrivateLetterRegistration,
  registeredAt?: bigint,
): "match" | "otherBinding" | "mismatch" {
  if (log.address.toLowerCase() !== address.toLowerCase()) return "mismatch";
  try {
    const event = contract.interface.parseLog(log);
    if (event?.name !== "LetterRegistered" || BigInt(event.args.messageId) !== BigInt(expected.messageId))
      return "mismatch";
    if (BigInt(event.args.recipientBinding) !== BigInt(expected.recipientBinding)) return "otherBinding";
    const matches = BigInt(event.args.deadline) === BigInt(expected.deadline) &&
      (registeredAt === undefined || BigInt(event.args.registeredAt) === registeredAt) &&
      String(event.args.blob.payloadHash).toLowerCase() === expected.ciphertextHash.toLowerCase();
    return matches ? "match" : "mismatch";
  } catch { return "mismatch"; }
}

function missingArchiveMethod(error: unknown) {
  return (isError(error, "CALL_EXCEPTION") && (error.data === "0x" || error.data === null)) ||
    (isError(error, "BAD_DATA") && error.value === "0x");
}

function letterRecordReader(contract: Contract, blockTag: number) {
  let legacy = false;
  const overrides = { blockTag };
  return async (messageId: string, recipientBinding: string) => {
    if (!legacy) {
      try {
        return await contract["letterRecord(uint128,uint256)"](messageId, recipientBinding, overrides);
      } catch (error) {
        if (!missingArchiveMethod(error)) throw error;
      }
    }
    const record = await contract["letterRecord(uint128)"](messageId, overrides);
    legacy = true;
    return record;
  };
}

async function registeredLetterTransaction(
  contract: Contract,
  address: string,
  expected: ExpectedPrivateLetterRegistration,
  blockNumber: number,
): Promise<string | undefined> {
  const readRecord = letterRecordReader(contract, blockNumber);
  const record = await readRecord(expected.messageId, expected.recipientBinding);
  const registeredAt = BigInt(record.registeredAt);
  if (registeredAt === 0n) return undefined;
  if (BigInt(record.recipientBinding) !== BigInt(expected.recipientBinding) ||
    BigInt(record.deadline) !== BigInt(expected.deadline) ||
    String(record.blob.payloadHash).toLowerCase() !== expected.ciphertextHash.toLowerCase())
    throw normalizeChainError(new Error("Message number belongs to another registered letter"), { category: "verification", operation: "verify" });

  const filter = contract.filters.LetterRegistered(expected.messageId);
  const fromBlock = Number(await contract.creationBlock({ blockTag: blockNumber }));
  const chunk = getEventScanConfig().blockChunk;
  const matches: { transactionHash: string }[] = [];
  for (let start = fromBlock; start <= blockNumber; start += chunk) {
    const logs = await contract.queryFilter(filter, start, Math.min(blockNumber, start + chunk - 1));
    for (const log of logs) {
      const comparison = compareLetterEvent(contract, address, log, expected, registeredAt);
      if (comparison === "otherBinding") continue;
      if (comparison === "mismatch")
        throw normalizeChainError(new Error("Private letter registration event does not match its record"), { category: "verification", operation: "verify" });
      matches.push(log);
    }
  }
  if (matches.length !== 1) throw new Error("Existing letter registration could not be confirmed");
  return matches[0].transactionHash;
}

/** Reconcile public state only. An absent registration or expired proof never authorizes a resend. */
export function checkPrivateLetter(input: {
  address: string; provider: Provider; chainId: string;
  expected: ExpectedPrivateLetterRegistration; transactionHash?: string;
}): Promise<PrivateLetterCheckResult> {
  return runChainRead({ read: async () => {
    const { provider, expected } = input;
    if ((await provider.getNetwork()).chainId !== BigInt(input.chainId))
      throw normalizeChainError(new Error("Private letter reader is connected to the wrong network"), { category: "validation", operation: "read" });
    const blockNumber = await provider.getBlockNumber();
    if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) throw new Error("Private letter check block is invalid");
    const anchor = await provider.getBlock(blockNumber);
    if (!anchor?.hash) throw new Error("Private letter check block is unavailable");
    const anchorCurrent = async () => (await provider.getBlock(blockNumber))?.hash === anchor.hash;
    const contract = createPrivateLetterContract(input.address, provider);
    // The desired registration may be under a replacement hash. Check it before
    // interpreting a failed original receipt as failure of the message itself.
    const transactionHash = await registeredLetterTransaction(contract, input.address, expected, blockNumber);
    if (transactionHash) {
      if (!await anchorCurrent()) return { state: "pending" };
      return { state: "confirmed", transactionHash };
    }
    if (!input.transactionHash) return { state: "pending" };
    const receipt = await provider.getTransactionReceipt(input.transactionHash);
    if (!receipt || receipt.blockNumber > blockNumber) return { state: "pending" };
    if (receipt.hash.toLowerCase() !== input.transactionHash.toLowerCase() ||
      receipt.to?.toLowerCase() !== input.address.toLowerCase())
      throw normalizeChainError(new Error("Private letter receipt does not match the original transaction"), { category: "verification", operation: "verify" });
    if ((await provider.getBlock(receipt.blockNumber))?.hash !== receipt.blockHash || !await anchorCurrent())
      return { state: "pending" };
    if (receipt.status === 0) return { state: "failed", transactionHash: input.transactionHash };
    if (receipt.status === 1) throw withConfirmedTransaction(
      new Error(receipt.logs.some(log => compareLetterEvent(contract, input.address, log, expected) === "match")
        ? "Letter receipt is confirmed but the registration record could not be verified"
        : "Letter transaction did not register the expected authenticated message"),
      input.transactionHash, "mismatch",
    );
    return { state: "pending" };
  } });
}

/** This proof can no longer execute, so retrying may safely prepare a fresh message. */
export class PrivateLetterPreparationExpiredError extends Error {
  constructor() {
    super("The receive authorization or its checkpoint expired before letter submission");
    this.name = "PrivateLetterPreparationExpiredError";
    normalizeChainError(this, { category: "validation", operation: "submit" });
  }
}

export class PrivateLetterTransactionFailedError extends Error {
  constructor(readonly transactionHash: string) {
    super("The private letter transaction reverted");
    this.name = "PrivateLetterTransactionFailedError";
    normalizeChainError(this, { category: "reverted", operation: "confirm" });
  }
}

/** Only events from the configured authenticated archive become inbox candidates. */
export function readPrivateLetters(contract: Contract): Promise<PrivateLetterChainRecord[]> {
  return runChainRead({ read: () => readPrivateLetterHistory(contract) });
}

// Older immutable archives have no counter. Read their block receipts to account for every
// registration without asking the provider about a particular recipient or message.
async function legacyLetterLogs(
  provider: Provider,
  address: string,
  topic: string,
  from: number,
  to: number,
) {
  const logs: TransactionReceipt["logs"][number][] = [];
  for (let number = from; number <= to; number++) {
    const block = await provider.getBlock(number);
    if (!block?.hash) throw new Error("Private letter archive block is unavailable");
    for (const hash of block.transactions) {
      const receipt = await provider.getTransactionReceipt(hash);
      if (receipt?.blockHash !== block.hash || receipt.hash !== hash)
        throw new Error("Private letter archive receipt is unavailable");
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() === address && log.topics[0] === topic) logs.push(log);
      }
    }
  }
  return logs;
}

async function readPrivateLetterHistory(contract: Contract): Promise<PrivateLetterChainRecord[]> {
  const provider = contract.runner?.provider;
  if (!provider) throw new Error("Private letter archive has no provider");
  const toBlock = await provider.getBlockNumber();
  const anchor = await provider.getBlock(toBlock);
  if (!anchor?.hash) throw new Error("Private letter archive block is unavailable");
  const event = contract.interface.getEvent("LetterRegistered");
  if (!event) throw new Error("Private letter archive ABI is incomplete");
  const fromBlock = Number(await contract.creationBlock({ blockTag: toBlock }));
  const address = (await contract.getAddress()).toLowerCase();
  let expectedCount: bigint | undefined;
  try {
    expectedCount = BigInt(await contract.letterCount({ blockTag: toBlock }));
  } catch (error) {
    if (!missingArchiveMethod(error)) throw error;
  }
  const readRecord = letterRecordReader(contract, toBlock);
  const chunk = getEventScanConfig().blockChunk;
  const letters: PrivateLetterChainRecord[] = [];
  const seen = new Set<string>();
  for (let start = fromBlock; start <= toBlock; start += chunk) {
    const end = Math.min(toBlock, start + chunk - 1);
    const logs =
      expectedCount === undefined
        ? await legacyLetterLogs(provider, address, event.topicHash, start, end)
        : await provider.getLogs({ address, topics: [event.topicHash], fromBlock: start, toBlock: end });
    logs.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
    for (const log of logs) {
      const parsed = contract.interface.parseLog(log)?.args;
      if (!parsed) throw new Error("Private letter event is invalid");
      const messageId = String(parsed.messageId);
      const recipientBinding = String(parsed.recipientBinding);
      const key = `${messageId}:${recipientBinding}`;
      if (seen.has(key)) throw new Error("Private letter history contains duplicate messages");
      seen.add(key);
      const record = await readRecord(messageId, recipientBinding);
      for (const field of ["recipientBinding", "registeredAt", "deadline"])
        if (BigInt(record[field]) !== BigInt(parsed[field])) throw new Error("Private letter record does not match its registration");
      for (const field of ["pointer", "payloadHash", "payloadLength", "segmentCount"])
        if (String(record.blob[field]).toLowerCase() !== String(parsed.blob[field]).toLowerCase()) throw new Error("Private letter archive reference does not match its registration");
      const blob = await readArchiveBlob({ pointer: record.blob.pointer, payloadHash: record.blob.payloadHash, payloadLength: record.blob.payloadLength, segmentCount: record.blob.segmentCount, blockTag: toBlock, getCode: (pointer, blockTag) => provider.getCode(pointer, blockTag) });
      letters.push({ messageId, recipientBinding, registeredAt: String(record.registeredAt), deadline: String(record.deadline), ciphertextHash: blob.payloadHash, ciphertext: blob.payload, transactionHash: log.transactionHash });
    }
  }
  if ((await provider.getBlock(toBlock))?.hash !== anchor.hash) throw new Error("Private letter archive was reorganized");
  if (expectedCount !== undefined && BigInt(seen.size) !== expectedCount)
    throw new Error("Private letter history is incomplete. Refresh the inbox or try another RPC.");
  return letters;
}

/** Wallet submission has no plaintext, credential, identity, recipient key or witness. */
export async function submitPrivateLetter(input: { address: string; draft: WalletDraft; letter: ProvenPrivateLetter; onWalletRequest?: () => () => void; onBroadcast?: (hash: string) => void; onStage?: (stage: "checking" | "submitting" | "confirming") => void }) {
  input.onStage?.("checking");
  const { draft } = input;
  const provider = draft.signer.provider;
  if (!provider || (await provider.getNetwork()).chainId !== draft.chainId)
    throw normalizeChainError(new Error("Transaction wallet is connected to the wrong network"), { category: "wallet", operation: "submit" });
  const contract = createPrivateLetterContract(input.address, draft.signer);
  const { delivery, ciphertext, proof } = input.letter;
  const expected = { ...delivery, ciphertextHash: keccak256(ciphertext) };
  const findRegistration = (blockNumber?: number) => runChainRead({
    read: async () => registeredLetterTransaction(contract, input.address, expected, blockNumber ?? await provider.getBlockNumber()),
  });
  const existing = await findRegistration();
  if (existing) return { transactionHash: existing };
  const block = await provider.getBlock("latest");
  if (!block) throw new Error("The latest chain block is unavailable");
  if (BigInt(block.timestamp) >= BigInt(delivery.deadline)) throw new PrivateLetterPreparationExpiredError();
  const authorization = createIdentityAuthorizationContract(await contract.AUTHORIZATION_STATE(), provider);
  try {
    await runChainRead({ read: () => authorization.validateCheckpoint(delivery.checkpointId, delivery.asOf) });
  } catch (error) {
    // Only this irreversible expiry permits discarding an uncertain prior attempt.
    // RPC failures retain the original message number so a retry can reconcile it.
    if (isError(error, "CALL_EXCEPTION") && error.data?.slice(0, 10) === id("CheckpointExpired()").slice(0, 10))
      throw new PrivateLetterPreparationExpiredError();
    throw error;
  }
  const fromBlock = await provider.getBlockNumber();
  if (!Number.isSafeInteger(fromBlock) || fromBlock < 0)
    throw normalizeChainError(new Error("Letter submission block is unavailable"), { category: "validation", operation: "submit" });
  const confirmed = await draft.submit<TransactionReceipt, ContractTransactionResponse>({
    fromBlock,
    send: async () => {
      input.onStage?.("submitting");
      const finishWalletRequest = input.onWalletRequest?.();
      try {
        return await contract.registerLetter(delivery, ciphertext, proof, { chainId: draft.chainId });
      } finally { finishWalletRequest?.(); }
    },
    expected: {
      to: input.address,
      data: contract.interface.encodeFunctionData("registerLetter", [delivery, ciphertext, proof]),
      value: 0n,
    },
    onSubmitted: hash => { draft.commit(() => input.onStage?.("confirming")); input.onBroadcast?.(hash); },
    requireSuccess: false,
  });
  const receipt = confirmed.receipt;
  if (receipt.status !== 1) {
    const concurrent = await findRegistration(receipt.blockNumber);
    if (concurrent) return { transactionHash: concurrent };
    throw new PrivateLetterTransactionFailedError(confirmed.transactionHash);
  }
  const registered = receipt.logs.some(log => compareLetterEvent(contract, input.address, log, expected) === "match");
  if (!registered) throw withConfirmedTransaction(
    new Error("Letter transaction did not register the expected authenticated message"),
    confirmed.transactionHash,
    "mismatch",
  );
  return { transactionHash: confirmed.transactionHash };
}
