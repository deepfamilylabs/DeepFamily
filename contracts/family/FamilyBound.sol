// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Reverse binding shared by the lineage index and the archive.
abstract contract FamilyBound {
  error InvalidDeepFamilyAddress();
  address public immutable DEEP_FAMILY;

  constructor(address deepFamily) {
    if (deepFamily.code.length == 0) revert InvalidDeepFamilyAddress();
    DEEP_FAMILY = deepFamily;
  }
}
