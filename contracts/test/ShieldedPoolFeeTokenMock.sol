// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract ShieldedPoolFeeTokenMock is ERC20 {
  constructor() ERC20("Fee DEEP", "FDEEP") {}

  function mint(address recipient, uint256 amount) external {
    _mint(recipient, amount);
  }

  function _update(address from, address to, uint256 amount) internal override {
    if (from != address(0) && to != address(0) && amount != 0) {
      super._update(from, to, amount - 1);
      super._update(from, address(0), 1);
    } else {
      super._update(from, to, amount);
    }
  }
}
