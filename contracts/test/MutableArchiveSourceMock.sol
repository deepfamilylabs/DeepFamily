// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract MutableArchiveSourceMock {
  address public archive;

  // Simulate a source that returns no owner instead of reverting for a missing token.
  function ownerOf(uint256) external pure returns (address) {
    return address(0);
  }

  function setArchive(address candidate) external {
    archive = candidate;
  }
}
