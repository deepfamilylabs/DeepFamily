// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract PrivateLetterPoolFactoryMock {
  address public immutable AUTHORIZATION_STATE;

  constructor(address state) {
    AUTHORIZATION_STATE = state;
  }
}
