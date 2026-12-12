// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "../family/DeepFamilyToken.sol";

contract DeepFamilyTokenHarness is DeepFamilyToken {
  function seedSupply(address account, uint256 amount) external {
    _mint(account, amount);
  }

  function setTotalAdditionsForTest(uint256 additions) external {
    totalAdditions = additions;
  }

  function forceBootstrapOwnerForTest(address account) external {
    _transferOwnership(account);
  }
}
