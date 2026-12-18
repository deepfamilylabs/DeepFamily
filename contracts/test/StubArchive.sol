// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {DeepFamilyArchive} from "../family/DeepFamilyArchive.sol";

contract StubArchive is DeepFamilyArchive {
  error StoreFailed();
  bool public immutable SHOULD_REVERT;

  constructor(address deepFamily, bool fail) DeepFamilyArchive(deepFamily) {
    SHOULD_REVERT = fail;
  }

  function _deployData(bytes memory data) internal override returns (address) {
    if (SHOULD_REVERT) revert StoreFailed();
    return super._deployData(data);
  }
}
