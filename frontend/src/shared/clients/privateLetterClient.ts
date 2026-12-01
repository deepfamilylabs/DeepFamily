import { type ContractRunner } from "ethers";
import { createChainContract } from "@deepfamily/chain-client";
import PrivateLetterArchive from "../../abi/PrivateLetterArchive.json";

export const PRIVATE_LETTER_ABI = PrivateLetterArchive.abi;

const legacyLetterRecord = "function letterRecord(uint128 messageId) view returns (tuple(tuple(bytes32 payloadHash, address pointer, uint64 payloadLength, uint32 segmentCount) blob, uint256 recipientBinding, uint64 registeredAt, uint64 deadline))";

export function createPrivateLetterContract(address: string, runner: ContractRunner) {
  return createChainContract(address, [...PRIVATE_LETTER_ABI, legacyLetterRecord], runner);
}
