// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

library QueryPage {
  uint256 internal constant ACCOUNTS = 200;
  uint256 internal constant PROFILES = 50;
  uint256 internal constant STORIES = 100;

  function fits(
    uint256 total,
    uint256 start,
    uint256 count,
    uint256 cap
  ) internal pure returns (bool) {
    return count == 0 || (count <= cap && start < total && count <= total - start);
  }
}
