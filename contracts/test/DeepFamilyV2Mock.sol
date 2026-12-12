// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {DeepFamily} from "../family/DeepFamily.sol";

contract DeepFamilyV2Mock is DeepFamily {
  uint256 public newValue;

  function setNewValue(uint256 v) external {
    newValue = v;
  }

  function version() external pure returns (string memory) {
    return "V2";
  }
}
