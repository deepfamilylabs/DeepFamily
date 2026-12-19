// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/// @dev Internal wire format only. Storage fields and public Reader results are unpacked.
library FamilyReadCodec {
  using SafeCast for uint256;

  struct VersionRef {
    bytes32 personHash;
    uint256 versionIndex;
  }

  function pack(uint256 a, uint256 b, uint256 c, uint256 d) internal pure returns (uint256) {
    return
      uint256(a.toUint64()) |
      (uint256(b.toUint64()) << 64) |
      (uint256(c.toUint64()) << 128) |
      (uint256(d.toUint64()) << 192);
  }

  function first(uint256 word) internal pure returns (uint256) {
    return word & type(uint64).max;
  }

  function second(uint256 word) internal pure returns (uint256) {
    return first(word >> 64);
  }

  function unpack(uint256 word) internal pure returns (uint256, uint256, uint256, uint256) {
    return (first(word), second(word), (word >> 128) & type(uint64).max, word >> 192);
  }
}
