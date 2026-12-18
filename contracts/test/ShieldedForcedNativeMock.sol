// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract ShieldedForcedNativeMock {
  error MissingFunding();
  constructor() payable {
    if (msg.value == 0) revert MissingFunding();
  }

  function force(address target) external {
    selfdestruct(payable(target));
  }
}
