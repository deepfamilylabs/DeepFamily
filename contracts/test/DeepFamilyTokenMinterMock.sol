// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "../family/DeepFamilyToken.sol";

contract DeepFamilyTokenMinterMock {
  address private immutable TOKEN_CONTRACT;

  constructor(address tokenContract_) {
    TOKEN_CONTRACT = tokenContract_;
  }

  function deepFamilyToken() external view returns (address) {
    return TOKEN_CONTRACT;
  }

  function mint(address miner) external returns (uint256) {
    return DeepFamilyToken(TOKEN_CONTRACT).mint(miner);
  }
}
