// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract SingleSignerWalletMock {
  // solhint-disable-next-line immutable-vars-naming
  address private immutable walletOwner;

  constructor(address owner_) {
    walletOwner = owner_;
  }

  function getThreshold() external pure returns (uint256) {
    return 1;
  }

  function getOwners() external view returns (address[] memory owners) {
    owners = new address[](1);
    owners[0] = walletOwner;
  }
}
