// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract ShieldedPoolTokenMock is ERC20 {
  constructor() ERC20("Test DEEP", "TDEEP") {}

  function mint(address recipient, uint256 amount) external {
    _mint(recipient, amount);
  }
}
