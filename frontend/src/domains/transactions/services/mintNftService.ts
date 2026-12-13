import type { ContractReceipt } from "../../../shared/clients/transactionTypes";
import { hexlify, keccak256 } from "ethers";
import { encodePublicStoryRecord } from "../../../shared/config/storyEncoding";
import { createDeepFamilyInterface } from "../../../shared/clients/contractFactory";
import { parseReceiptEvents } from "../api/txGateway";
import { withTransactionHash } from "@deepfamily/chain-client";
import {
  assertUnicodeScalarString,
  computeSuiteCommitment,
  buildMintProfile,
} from "@deepfamily/protocol-core";

export type MintDisclosurePublicSignals = {
  identityCommitment: bigint;
  disclosureBinding: bigint;
  minter: bigint;
  suiteCommitment: bigint;
};

export type MintProfile = ReturnType<typeof buildMintProfile>;

export type MintPersonVersionNFTFn = (
  proof: any,
  publicSignals: MintDisclosurePublicSignals,
  versionIndex: number,
  birthCutoff: number,
  profile: MintProfile,
  avatar: string,
  storyPayload: string,
  expectedStoryPayloadHash: string,
) => Promise<ContractReceipt>;

export type MintReceiptEvent = {
  personHash: string;
  tokenId: string;
  owner: string;
  versionIndex: number;
  disclosureMask: number;
  timestamp: number;
};

export type ExecuteMintFlowParams = {
  contract: any;
  address: string;
  personHash: string;
  versionIndex: number;
  proofEnvelope: any;
  publicSignals: MintDisclosurePublicSignals;
  selfSuiteId: number;
  birthCutoff: number;
  profile: MintProfile;
  avatar: string;
  storyTitle?: string;
  story?: string;
  mintPersonVersionNFT: MintPersonVersionNFTFn;
  /**
   * Reads the caller's endorsement; defaults to `contract`. Callers pass a
   * reader on the app's own RPC, since a wallet provider can answer from a
   * cached block right after the endorsement confirmed.
   */
  endorsementReader?: any;
};

export type ExecuteMintFlowResult =
  | {
      requiresEndorsement: true;
    }
  | {
      requiresEndorsement: false;
      receipt: ContractReceipt;
      transactionHash: string;
      blockNumber: number;
      tokenId: string;
      event: MintReceiptEvent;
    };

export function encodeMintBiography(storyTitle: string, story: string) {
  assertUnicodeScalarString(storyTitle, "Mint biography title");
  if (story === "" && storyTitle.trim()) {
    throw new Error("Add biography content before setting a title");
  }
  return story === ""
      ? "0x"
      : hexlify(
          encodePublicStoryRecord({
            title: storyTitle,
            content: story,
            recordType: 0,
            attachmentURI: "",
          }),
        );
}

export async function executeMintFlow({
  contract,
  address,
  personHash,
  versionIndex,
  proofEnvelope,
  publicSignals,
  selfSuiteId,
  birthCutoff,
  profile,
  avatar,
  storyTitle = "",
  story = "",
  mintPersonVersionNFT,
  endorsementReader = contract,
}: ExecuteMintFlowParams): Promise<ExecuteMintFlowResult> {
  if (!Number.isInteger(selfSuiteId) || selfSuiteId <= 0 || selfSuiteId > 0xffff_ffff) {
    throw new Error("Target identity suite must be a nonzero uint32");
  }
  if (publicSignals.suiteCommitment !== computeSuiteCommitment(selfSuiteId)) {
    throw new Error("Disclosure suite commitment does not match the registered identity suite");
  }

  const payload = encodeMintBiography(storyTitle, story);
  const payloadHash = keccak256(payload);
  // Apply the protocol allowlist again before any contract call.
  const publicProfile = buildMintProfile(profile);
  const { versionIndex: endorsedIdx } = await endorsementReader.endorsementOf(personHash, address);
  if (Number(endorsedIdx) !== Number(versionIndex)) {
    return { requiresEndorsement: true };
  }

  const contractAddress = await contract.getAddress();
  const receipt = await mintPersonVersionNFT(
    proofEnvelope,
    publicSignals,
    versionIndex,
    birthCutoff,
    publicProfile,
    avatar,
    payload,
    payloadHash,
  );

  const eventInterface = createDeepFamilyInterface();
  const mintedEvent = parseReceiptEvents(receipt, eventInterface, contractAddress).find(
    (event) =>
      event.name === "PersonNFTMinted" &&
      String(event.args.personHash).toLowerCase() === personHash.toLowerCase() &&
      String(event.args.owner).toLowerCase() === address.toLowerCase() &&
      BigInt(event.args.versionIndex) === BigInt(versionIndex) &&
      Number(event.args.disclosureMask) === publicProfile.disclosureMask,
  );
  const transactionHash = receipt.hash || receipt.transactionHash || "";
  if (!mintedEvent) {
    throw Object.assign(
      withTransactionHash(new Error("Mint receipt is missing the expected NFT event"), transactionHash),
      { transactionConfirmed: true, verificationFailure: "mismatch" },
    );
  }
  const tokenId = String(mintedEvent.args.tokenId);

  return {
    requiresEndorsement: false,
    receipt,
    transactionHash,
    blockNumber: Number(receipt.blockNumber || 0),
    tokenId,
    event: {
      personHash: mintedEvent.args.personHash,
      tokenId,
      owner: mintedEvent.args.owner,
      versionIndex,
      disclosureMask: Number(mintedEvent.args.disclosureMask),
      timestamp: Number(mintedEvent.args.timestamp),
    },
  };
}
