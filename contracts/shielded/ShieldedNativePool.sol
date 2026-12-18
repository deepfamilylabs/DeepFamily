// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LowLevelCall} from "@openzeppelin/contracts/utils/LowLevelCall.sol";
import {ShieldedPoolCore} from "./ShieldedPoolCore.sol";

contract ShieldedNativePool is ShieldedPoolCore {
  error UnexpectedNativeValue();
  error NativeTransferFailed();

  constructor(
    address lineageIndex,
    address verifier,
    address authorizationState,
    address receiveVerifier
  ) ShieldedPoolCore(lineageIndex, verifier, authorizationState, receiveVerifier) {}

  function assetKind() external pure override returns (uint8) {
    return 1;
  }

  function shield(
    uint256 amount,
    ActionData calldata data,
    bytes calldata proof
  ) external payable nonReentrant {
    _validateAmount(amount);
    if (msg.value != amount) revert UnexpectedNativeValue();
    _execute(Action.Shield, data, proof, amount, address(0));
    totalShielded += amount;
    _assertCollateral();
    _appendOutputs(Action.Shield, data);
  }

  function _assetBalance() internal view override returns (uint256) {
    return address(this).balance;
  }

  function _pay(address recipient, uint256 amount) internal override {
    // The unshield proof binds both values. Never copy recipient-controlled return data.
    if (!LowLevelCall.callNoReturn(recipient, amount, "")) revert NativeTransferFailed();
  }
}
