import { AbiCoder, keccak256, toBeHex, zeroPadValue } from "ethers";
import {
  MAX_UINT160,
  MAX_UINT256,
  MAX_UINT32,
  VERSION_HASH_DOMAIN,
} from "./constants.js";
import { bigintFrom, normalizeBytes32 } from "./bytes.js";
import { assertAddress } from "./identity.js";
import { protocolAssert } from "./errors.js";

const abiCoder = AbiCoder.defaultAbiCoder();

export function computeVersionHash(input) {
  const encoded = abiCoder.encode(
    ["bytes32", "bytes32", "bytes32", "uint256", "bytes32", "uint256"],
    [
      VERSION_HASH_DOMAIN,
      normalizeBytes32(input.personHash, "personHash"),
      normalizeBytes32(input.fatherHash, "fatherHash"),
      bigintFrom(input.fatherVersionIndex, "fatherVersionIndex", MAX_UINT256),
      normalizeBytes32(input.motherHash, "motherHash"),
      bigintFrom(input.motherVersionIndex, "motherVersionIndex", MAX_UINT256),
    ],
  );
  return keccak256(encoded);
}

export function packSubmitterAndSelfSuiteId(submitter, selfSuiteId) {
  const address = BigInt(assertAddress(submitter, "submitter"));
  const suite = bigintFrom(selfSuiteId, "selfSuiteId", MAX_UINT32);
  protocolAssert(suite !== 0n, "ZERO_IDENTITY_SUITE", "selfSuiteId must be nonzero");
  return address | (suite << 160n);
}

export function unpackSubmitterAndSelfSuiteId(value) {
  const packed = bigintFrom(value, "submitterAndSelfSuiteId", MAX_UINT256);
  protocolAssert(
    packed >> 192n === 0n,
    "PACKED_SIGNAL_OUT_OF_RANGE",
    "submitterAndSelfSuiteId has nonzero bits above bit 191",
  );
  const submitter = packed & MAX_UINT160;
  const selfSuiteId = (packed >> 160n) & MAX_UINT32;
  protocolAssert(selfSuiteId !== 0n, "ZERO_IDENTITY_SUITE", "Packed selfSuiteId must be nonzero");
  return {
    submitter: assertAddress(zeroPadValue(toBeHex(submitter), 20), "packed submitter"),
    selfSuiteId: Number(selfSuiteId),
  };
}

export function assertSubmitterAndSelfSuiteId(input) {
  const unpacked = unpackSubmitterAndSelfSuiteId(input.submitterAndSelfSuiteId);
  if (input.expectedSubmitter !== undefined) {
    protocolAssert(
      unpacked.submitter.toLowerCase() ===
        assertAddress(input.expectedSubmitter, "expectedSubmitter").toLowerCase(),
      "PACKED_SUBMITTER_MISMATCH",
      "Packed submitter does not match the expected wallet",
    );
  }
  if (input.expectedSelfSuiteId !== undefined) {
    const expectedSuite = bigintFrom(input.expectedSelfSuiteId, "expectedSelfSuiteId", MAX_UINT32);
    protocolAssert(
      BigInt(unpacked.selfSuiteId) === expectedSuite,
      "PACKED_IDENTITY_SUITE_MISMATCH",
      "Packed selfSuiteId does not match the expected identity suite",
    );
  }
  return unpacked;
}
