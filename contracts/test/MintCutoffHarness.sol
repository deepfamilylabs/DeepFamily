// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {MintCalendar} from "../libraries/MintCalendar.sol";

contract MintCutoffHarness {
  function dailyCutoffs(
    uint256 start,
    uint256 count
  ) external pure returns (uint256[] memory cutoffs) {
    cutoffs = new uint256[](count);
    for (uint256 i = 0; i < count; ++i) {
      cutoffs[i] = MintCalendar.birthCutoffAt(start + i * 1 days);
    }
  }
}
