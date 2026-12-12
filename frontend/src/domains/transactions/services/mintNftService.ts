import type { ContractReceipt } from "../../../shared/clients/transactionTypes";
import { hexlify, keccak256 } from "ethers";
import { encodePublicStoryRecord } from "../../../shared/config/storyEncoding";
import { createDeepFamilyInterface } from "../../../shared/clients/contractFactory";
import { parseReceiptEvents } from "../api/txGateway";
import { withTransactionHash } from "@deepfamily/chain-client";
import {
  assertUnicodeScalarString,
  computeSuiteCommitment,
} from "@deepfamily/protocol-core";

export type MintDisclosurePublicSignals = {
  identityCommitment: bigint;
  disclosureBinding: bigint;
  minter: bigint;
  suiteCommitment: bigint;
};

export type MintCoreInfo = {
  basicInfo: {
    identityCommitment: string;
    isBirthBC: boolean;
    birthYear: number;
    birthMonth: number;
    birthDay: number;
    gender: number;
  };
  supplementInfo: {
    fullName: string;
    birthPlace: string;
    isDeathBC: boolean;
    deathYear: number;
    deathMonth: number;
    deathDay: number;
    deathPlace: string;
  };
};

export type MintPersonVersionNFTFn = (
  proof: any,
  publicSignals: MintDisclosurePublicSignals,
  versionIndex: number,
  tokenURI: string,
  coreInfo: MintCoreInfo,
  storyPayload: string,
  expectedStoryPayloadHash: string,
) => Promise<ContractReceipt>;

export type MintReceiptEvent = {
  personHash: string;
  tokenId: string;
  owner: string;
  versionIndex: number;
  tokenURI: string;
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
  tokenURI: string;
  coreInfo: MintCoreInfo;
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

export async function executeMintFlow({
  contract,
  address,
  personHash,
  versionIndex,
  proofEnvelope,
  publicSignals,
  selfSuiteId,
  tokenURI,
  coreInfo,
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

  assertUnicodeScalarString(storyTitle, "Mint biography title");
  if (story === "" && storyTitle.trim()) {
    throw new Error("Add biography content before setting a title");
  }
  const payload =
    story === ""
      ? "0x"
      : hexlify(
          encodePublicStoryRecord({
            title: storyTitle,
            content: story,
            recordType: 0,
            attachmentURI: "",
          }),
        );
  const payloadHash = keccak256(payload);
  const frozenCoreInfo = structuredClone(coreInfo);
  const { versionIndex: endorsedIdx } = await endorsementReader.endorsementOf(personHash, address);
  if (Number(endorsedIdx) !== Number(versionIndex)) {
    return { requiresEndorsement: true };
  }

  const contractAddress = await contract.getAddress();
  const receipt = await mintPersonVersionNFT(
    proofEnvelope,
    publicSignals,
    versionIndex,
    tokenURI,
    frozenCoreInfo,
    payload,
    payloadHash,
  );

  const eventInterface = createDeepFamilyInterface();
  const mintedEvent = parseReceiptEvents(receipt, eventInterface, contractAddress).find(
    (event) =>
      event.name === "PersonNFTMinted" &&
      String(event.args.personHash).toLowerCase() === personHash.toLowerCase() &&
      String(event.args.owner).toLowerCase() === address.toLowerCase() &&
      BigInt(event.args.versionIndex) === BigInt(versionIndex),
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
      tokenURI: mintedEvent.args.tokenURI,
      timestamp: Number(mintedEvent.args.timestamp),
    },
  };
}
