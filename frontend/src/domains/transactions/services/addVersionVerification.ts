import { ethers } from "ethers";
import { readConfirmedDetails } from "@deepfamily/chain-client";
import { createDeepFamilyContract, createDeepFamilyReaderContract } from "../../../shared/clients/contractFactory";
import { parseVersionDetailsResult } from "../../../shared/model";
import type { AddVersionResult } from "./addVersionService";

function sameHex(left: string | undefined, right: string | undefined): boolean {
  return Boolean(left && right && left.toLowerCase() === right.toLowerCase());
}

export async function assertNewPersonVersion(input: {
  contractAddress: string;
  runner: ethers.ContractRunner;
  personHash: string;
  versionHash: string;
}): Promise<void> {
  const contract = createDeepFamilyContract(input.contractAddress, input.runner);
  if (await contract.versionExists(input.personHash, input.versionHash)) throw duplicateVersionError();
}

function duplicateVersionError(): Error {
  return Object.assign(new Error("DuplicateVersion"), {
    reason: "DuplicateVersion",
    __dfDecodedReason: "DuplicateVersion",
  });
}

export async function verifyConfirmedVersion(input: {
  runner: ethers.ContractRunner;
  contractAddress: string;
  readerAddress: string;
  result: AddVersionResult;
  expectedPersonHash: string;
  expectedFatherHash: string;
  expectedMotherHash: string;
  expectedFatherVersionIndex: number;
  expectedMotherVersionIndex: number;
  expectedSubmitter: string;
}) {
  const reader = createDeepFamilyReaderContract(input.readerAddress, input.runner);
  const at = { blockTag: input.result.blockNumber };
  const [readerDeepFamily, rawDetails] = await readConfirmedDetails(
    input.result.transactionHash,
    () => Promise.all([
      reader.DEEP_FAMILY(at),
      reader.getVersionDetails(input.result.hash, input.result.index, ethers.ZeroAddress, at),
    ]),
  );
  if (!sameHex(readerDeepFamily, input.contractAddress)) {
    throw new Error("Reader and DeepFamily binding mismatch after confirmation");
  }
  const details = parseVersionDetailsResult(rawDetails);
  const version = details.version;
  const sameUnsignedInteger = (
    actual: string | number | undefined,
    expected: string | number | bigint,
  ): boolean => {
    try {
      return actual !== undefined && BigInt(actual) === BigInt(expected);
    } catch {
      return false;
    }
  };
  const versionMatches =
    sameHex(version.personHash, input.expectedPersonHash) &&
    sameUnsignedInteger(version.versionIndex, input.result.index) &&
    sameHex(version.fatherHash, input.expectedFatherHash) &&
    sameHex(version.motherHash, input.expectedMotherHash) &&
    sameUnsignedInteger(version.fatherVersionIndex, input.expectedFatherVersionIndex) &&
    sameUnsignedInteger(version.motherVersionIndex, input.expectedMotherVersionIndex) &&
    sameHex(version.addedBy, input.expectedSubmitter);
  if (!versionMatches) throw new Error("Confirmed Reader version does not match the prepared submission");
  return details;
}

