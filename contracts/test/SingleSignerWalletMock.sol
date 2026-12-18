// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract SingleSignerWalletMock {
  address private immutable WALLET_OWNER;

  constructor(address owner_) {
    WALLET_OWNER = owner_;
  }

  function getThreshold() external pure returns (uint256) {
    return 1;
  }

  function getOwners() external view returns (address[] memory owners) {
    owners = new address[](1);
    owners[0] = WALLET_OWNER;
  }
}
