import type { ContractReceipt } from "../../../shared/clients/transactionTypes";
import { ethers, type JsonRpcSigner, type Provider } from "ethers";
import {
  computeStoryHead,
  computeStoryRecordHash,
  readStoryRecord,
  STORY_BIOGRAPHY_SCHEMA_ID,
} from "@deepfamily/protocol-core";
import {
  createArchiveInterface,
  createDeepFamilyReaderContract,
  createDeepFamilyInterface,
} from "../../../shared/clients/contractFactory";
import { parseReceiptEvents } from "../api/txGateway";
import { executeChainTransaction, withTransactionHash } from "@deepfamily/chain-client";
import {
  archivePreviewRejectedError,
  archiveValidationError,
  assertBlobRefMatches,
  estimateArchiveTransaction,
  type ArchiveTransactionPreview,
} from "./archiveTransaction";

/** Mint and its initial biography are estimated, sent, and verified as one transaction. */
export async function mintBiographyTransaction(input: {
  contract: any;
  readerAddress: string;
  signer: JsonRpcSigner;
  args: readonly unknown[];
  personHash: string;
  confirm: (preview: ArchiveTransactionPreview) => Promise<boolean>;
  assertActive?: () => void;
  readbackProvider?: Provider;
  onSubmitted?: (transactionHash: string) => void;
  onConfirmed?: (transactionHash: string, receipt: ContractReceipt) => void;
}) {
  const { contract, signer } = input;
  const readbackProvider = input.readbackProvider ?? signer.provider;
  // Clone nested proof/profile data too; edits during the preview cannot alter the call.
  const args = structuredClone(input.args);
  const payload = String(args[6]);
  if (ethers.keccak256(payload) !== args[7])
    throw archiveValidationError("Mint biography hash mismatch", {
      key: "archive.errors.encodingMismatch",
    });
  const [author, network, readbackNetwork, archiveAddress, contractAddress] = await Promise.all([
    signer.getAddress(),
    signer.provider.getNetwork(),
    readbackProvider.getNetwork(),
    contract.archive(),
    contract.getAddress(),
  ]);
  if (network.chainId !== readbackNetwork.chainId) {
    throw archiveValidationError("Mint verification RPC is connected to a different network", {
      key: "archive.errors.walletScopeChanged",
    });
  }
  const calldata = contract.interface.encodeFunctionData("mintPersonVersionNFT", args);
  const preview = await estimateArchiveTransaction({
    contractMethod: contract.mintPersonVersionNFT,
    args,
    provider: signer.provider,
    calldata,
    payload,
    kind: "Mint",
  });
  if (!(await input.confirm(preview)))
    throw archivePreviewRejectedError("Mint cancelled before wallet request");
  input.assertActive?.();
  const [currentAuthor, currentNetwork, fromBlock] = await Promise.all([
    signer.getAddress(),
    signer.provider.getNetwork(),
    signer.provider.getBlockNumber(),
  ]);
  input.assertActive?.();
  if (
    author.toLowerCase() !== currentAuthor.toLowerCase() ||
    network.chainId !== currentNetwork.chainId
  )
    throw archiveValidationError("Wallet network or account changed; preview the mint again", {
      key: "archive.errors.walletScopeChanged",
    });
  const { receipt, transactionHash } = await executeChainTransaction<ContractReceipt>({
    fromBlock,
    assertActive: input.assertActive,
    send: () => contract.mintPersonVersionNFT(...args, { gasLimit: preview.gasLimit }),
    expected: { chainId: network.chainId, from: author, to: contractAddress, data: calldata, value: 0n },
    onSubmitted: input.onSubmitted,
  });
  let transactionConfirmed = false;
  let verificationFailure: "read" | "mismatch" = "mismatch";
  const readDetails = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch (error) {
      verificationFailure = "read";
      throw error;
    }
  };
  try {
    const mints = parseReceiptEvents(receipt, createDeepFamilyInterface(), contractAddress).filter(
      (event) => event.name === "PersonNFTMinted",
    );
    const mint = mints[0]?.args;
    if (
      Number(receipt?.status) !== 1 ||
      String(receipt.hash ?? receipt.transactionHash).toLowerCase() !== transactionHash.toLowerCase() ||
      mints.length !== 1 ||
      String(mint.personHash).toLowerCase() !== input.personHash.toLowerCase() ||
      Number(mint.disclosureMask) !== (args[4] as { disclosureMask: number }).disclosureMask ||
      String(mint.owner).toLowerCase() !== author.toLowerCase() ||
      BigInt(mint.versionIndex) !== BigInt(args[2] as number)
    )
      throw archiveValidationError("Mint receipt does not match the frozen submission", {
        key: "archive.errors.confirmationMismatch",
      });
    transactionConfirmed = true;
    input.onConfirmed?.(transactionHash, receipt);
    const blockTag = receipt.blockNumber;
    const reader = createDeepFamilyReaderContract(input.readerAddress, readbackProvider);
    const [profiles, stories, boundFamily, boundArchive] = await readDetails(() => Promise.all([
      reader.getNFTProfiles([mint.tokenId], { blockTag }),
      reader.getStorySummaries([mint.tokenId], { blockTag }),
      reader.DEEP_FAMILY({ blockTag }),
      reader.ARCHIVE({ blockTag }),
    ]));
    if (
      ethers.getAddress(boundFamily) !== ethers.getAddress(contractAddress) ||
      ethers.getAddress(boundArchive) !== ethers.getAddress(archiveAddress) ||
      profiles.length !== 1 || stories.length !== 1
    )
      throw archiveValidationError("Reader does not match the mint or its archive", {
        key: "archive.errors.confirmationMismatch",
      });
    const [profile] = profiles;
    const [{ state, initial: ref }] = stories;
    // The event identifies the token and mask. Compare the entire immutable profile
    // at the receipt block, including the nickname and both groups of public fields.
    const { nickname, disclosureMask, identity, supplement, avatar } = profile;
    const profileType = createDeepFamilyInterface().getFunction("mintPersonVersionNFT")!.inputs[4];
    const encode = (value: unknown) => ethers.AbiCoder.defaultAbiCoder().encode([profileType], [value]);
    if (encode({ nickname, disclosureMask, identity, supplement }) !== encode(args[4])) {
      throw archiveValidationError("Mint profile does not match the reviewed fields", {
        key: "archive.errors.confirmationMismatch",
      });
    }
    const avatarBytes = ethers.getBytes(String(args[5]));
    if (avatarBytes.length) {
      assertBlobRefMatches(avatar, {
        payloadHash: ethers.keccak256(avatarBytes),
        payloadLength: avatarBytes.length,
        segmentCount: 1,
      });
    } else if (avatar.pointer !== ethers.ZeroAddress || BigInt(avatar.payloadLength) !== 0n ||
      BigInt(avatar.segmentCount) !== 0n || avatar.payloadHash !== ethers.ZeroHash) {
      throw archiveValidationError("Mint unexpectedly included a portrait", {
        key: "archive.errors.confirmationMismatch",
      });
    }
    const events = parseReceiptEvents(receipt, createArchiveInterface(), archiveAddress).filter(
      (event) =>
        event.name === "StoryRecordAppended" &&
        BigInt(event.args.tokenId) === BigInt(mint.tokenId) &&
        BigInt(event.args.index) === 0n,
    );
    if (preview.payloadBytes === 0) {
      if (events.some((event) => event.args.schemaId === STORY_BIOGRAPHY_SCHEMA_ID) ||
          (BigInt(state.totalRecords) > 0n && ref.schemaId === STORY_BIOGRAPHY_SCHEMA_ID))
        throw archiveValidationError("An empty biography unexpectedly produced a record", {
          key: "archive.errors.confirmationMismatch",
        });
      return receipt;
    }
    const event = events[0]?.args;
    if (
      events.length !== 1 ||
      event.schemaId !== STORY_BIOGRAPHY_SCHEMA_ID ||
      String(event.author).toLowerCase() !== author.toLowerCase()
    )
      throw archiveValidationError("Mint biography event is missing or mismatched", {
        key: "archive.errors.confirmationMismatch",
      });
    const expected = {
      payloadHash: preview.payloadHash,
      payloadLength: preview.payloadBytes,
      segmentCount: preview.segmentCount,
    };
    assertBlobRefMatches(event.blob, expected);
    assertBlobRefMatches(ref.blob, { ...expected, pointer: event.blob.pointer });
    if (
      ref.schemaId !== STORY_BIOGRAPHY_SCHEMA_ID ||
      String(ref.author).toLowerCase() !== author.toLowerCase() ||
      BigInt(ref.timestamp) !== BigInt(event.timestamp)
    )
      throw archiveValidationError("Mint biography reference does not match its event", {
        key: "archive.errors.confirmationMismatch",
      });
    const restored = await readStoryRecord({
      recordRef: ref,
      blockTag,
      getCode: (address, block) => readDetails(() => readbackProvider.getCode(address, block)),
    });
    if (ethers.hexlify(restored.payload) !== payload || restored.decoded?.recordType !== 0)
      throw archiveValidationError("Mint biography readback does not match the submitted bytes", {
        key: "archive.errors.confirmationMismatch",
      });
    const recordHash = computeStoryRecordHash({
      chainId: network.chainId,
      archive: archiveAddress,
      tokenId: mint.tokenId,
      index: 0,
      schemaId: ref.schemaId,
      payloadHash: preview.payloadHash,
      payloadLength: preview.payloadBytes,
      author: ref.author,
      timestamp: ref.timestamp,
    });
    const head = computeStoryHead({ previousHead: ethers.ZeroHash, recordHash });
    if (
      event.recordHash !== recordHash ||
      event.newHead !== head ||
      BigInt(state.totalRecords) < 1n ||
      BigInt(state.totalPayloadLength) < BigInt(preview.payloadBytes) ||
      (BigInt(state.totalRecords) === 1n &&
        (state.recordsHead !== head ||
          BigInt(state.totalPayloadLength) !== BigInt(preview.payloadBytes)))
    )
      throw archiveValidationError("Mint biography commitment does not match the final story state", {
        key: "archive.errors.confirmationMismatch",
      });
    return receipt;
  } catch (error) {
    throw Object.assign(withTransactionHash(error, transactionHash), {
      transactionConfirmed,
      ...(transactionConfirmed ? { verificationFailure } : {}),
    });
  }
}
