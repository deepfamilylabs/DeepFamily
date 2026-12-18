// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LowLevelCall} from "@openzeppelin/contracts/utils/LowLevelCall.sol";

contract ShieldedNativeReceiverMock {
  error ReceiverRejected();
  uint8 private _mode;
  address private _target;
  bytes private _callData;

  function configure(uint8 mode, address target, bytes calldata callData) external {
    _mode = mode;
    _target = target;
    _callData = callData;
  }

  receive() external payable {
    _handlePayment();
  }

  function _handlePayment() private {
    if (_mode == 1) revert ReceiverRejected();
    if (_mode == 2 && !LowLevelCall.callNoReturn(_target, _callData)) revert ReceiverRejected();
    if (_mode == 3 && !LowLevelCall.callNoReturn(_target, msg.value, "")) revert ReceiverRejected();
  }
}
