// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {FamilyReadCodec as Codec} from "../libraries/FamilyReadCodec.sol";

contract FamilyReadCodecHarness {
  function fields(
    uint256 a,
    uint256 b,
    uint256 c,
    uint256 d
  ) external pure returns (uint256 word, uint256[4] memory values) {
    word = Codec.pack(a, b, c, d);
    (values[0], values[1], values[2], values[3]) = Codec.unpack(word);
  }
}
