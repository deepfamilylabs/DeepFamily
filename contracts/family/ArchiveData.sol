// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SSTORE2} from "solady/src/utils/SSTORE2.sol";

/// @dev Archive segments use STOP followed by the exact payload bytes.
library ArchiveData {
  function write(bytes memory payload) internal returns (address) {
    return SSTORE2.write(payload);
  }

  function read(
    address pointer,
    uint256 offset,
    uint256 length
  ) internal view returns (bytes memory) {
    uint256 end = offset + length;
    // A damaged biography pointer must never block rendering the rest of an NFT.
    if (pointer.code.length <= end) return "";
    return SSTORE2.read(pointer, offset, end);
  }
}
