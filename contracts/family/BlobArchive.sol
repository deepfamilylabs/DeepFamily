// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {ArchiveData} from "./ArchiveData.sol";

/** @dev Shared creation of immutable archive segments and manifest pages. */
abstract contract BlobArchive {
  error InvalidPayloadLength();

  uint256 public constant MAX_SEGMENT_PAYLOAD_LENGTH = 16_384;
  uint256 public constant MAX_MANIFEST_ENTRIES = 1_024;

  /** @dev The caller supplies the keccak256 digest computed from this payload. */
  function _storeBlob(
    bytes calldata payload,
    bytes32 payloadHash
  ) internal returns (IDeepFamilyArchive.BlobRef memory blob) {
    uint256 length = payload.length;
    if (length == 0 || length > type(uint64).max) revert InvalidPayloadLength();
    uint256 count = (length - 1) / MAX_SEGMENT_PAYLOAD_LENGTH + 1;
    if (count > type(uint32).max) revert InvalidPayloadLength();
    blob.payloadHash = payloadHash;
    blob.payloadLength = uint64(length);
    blob.segmentCount = uint32(count);
    address[] memory segments = new address[](count);
    for (uint256 i; i < count; i++) {
      uint256 start = i * MAX_SEGMENT_PAYLOAD_LENGTH;
      uint256 end = start + MAX_SEGMENT_PAYLOAD_LENGTH;
      if (end > length) end = length;
      segments[i] = _deployData(payload[start:end]);
    }
    blob.pointer = count == 1 ? segments[0] : _storeManifest(segments, blob);
  }

  function _storeManifest(
    address[] memory segments,
    IDeepFamilyArchive.BlobRef memory blob
  ) internal returns (address nextPage) {
    uint256 pageCount = (segments.length - 1) / MAX_MANIFEST_ENTRIES + 1;
    for (uint256 remaining = pageCount; remaining > 0; remaining--) {
      uint256 pageIndex = remaining - 1;
      uint256 firstIndex = pageIndex * MAX_MANIFEST_ENTRIES;
      uint256 entries = segments.length - firstIndex;
      if (entries > MAX_MANIFEST_ENTRIES) entries = MAX_MANIFEST_ENTRIES;
      // Twelve spare bytes keep the final 32-byte address store inside allocated memory.
      bytes memory packedAddresses = new bytes(entries * 20 + 12);
      for (uint256 i; i < entries; i++) {
        address segment = segments[firstIndex + i];
        assembly ("memory-safe") {
          mstore(add(add(packedAddresses, 0x20), mul(i, 20)), shl(96, segment))
        }
      }
      assembly ("memory-safe") {
        mstore(packedAddresses, mul(entries, 20))
      }
      nextPage = _deployData(
        abi.encodePacked(
          bytes4("DFBP"),
          uint8(1),
          uint32(pageIndex),
          uint32(pageCount),
          uint32(firstIndex),
          uint32(entries),
          nextPage,
          blob.payloadLength,
          blob.segmentCount,
          blob.payloadHash,
          packedAddresses
        )
      );
    }
  }

  function _deployData(bytes memory data) internal virtual returns (address) {
    return address(new ArchiveData(data));
  }
}
