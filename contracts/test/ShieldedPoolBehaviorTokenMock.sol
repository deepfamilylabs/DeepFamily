// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {LowLevelCall} from "@openzeppelin/contracts/utils/LowLevelCall.sol";

contract ShieldedPoolBehaviorTokenMock is ERC20 {
  error TokenCallbackFailed();
  uint8 private immutable PRECISION;
  uint8 private _behavior;
  address private _watchedFrom;
  address private _watchedTo;
  address private _callbackTarget;
  bytes private _callbackData;

  constructor(uint8 precision) ERC20("Behavior asset", "BHV") {
    PRECISION = precision;
  }

  function decimals() public view override returns (uint8) {
    return PRECISION;
  }

  function mint(address recipient, uint256 amount) external {
    _mint(recipient, amount);
  }

  function burn(address account, uint256 amount) external {
    _burn(account, amount);
  }

  function setBehavior(uint8 behavior, address watchedFrom, address watchedTo) external {
    _behavior = behavior;
    _watchedFrom = watchedFrom;
    _watchedTo = watchedTo;
  }

  function setCallback(address target, bytes calldata callData) external {
    _callbackTarget = target;
    _callbackData = callData;
  }

  function _update(address from, address to, uint256 amount) internal override {
    if (
      from == address(0) ||
      to == address(0) ||
      amount == 0 ||
      (_watchedFrom != address(0) && from != _watchedFrom) ||
      (_watchedTo != address(0) && to != _watchedTo)
    ) {
      super._update(from, to, amount);
      return;
    }
    if (_behavior == 1) {
      super._update(from, to, amount - 1);
      super._update(from, address(0), 1);
      return;
    }
    super._update(from, to, amount);
    if (_behavior == 2) super._update(from, address(0), 1);
    if (_behavior == 3) super._update(address(0), from, amount * 2);
    if (_behavior == 4) super._update(to, address(0), amount * 2);
    if (_behavior == 5) {
      if (!LowLevelCall.callNoReturn(_callbackTarget, _callbackData)) revert TokenCallbackFailed();
    }
  }
}
