// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract MutableArchiveSourceMock {
  error InvalidBatchSize();
  address public archive;
  bool public outdated;

  function markOutdated() external {
    outdated = true;
  }

  function packedStatsPage(
    bytes32,
    address,
    uint256,
    uint256
  ) external view returns (uint256[] memory) {
    if (outdated) revert InvalidBatchSize();
    return new uint256[](0);
  }

  // The empty stats response is intentionally too short for this record.
  function personVersionsCount(bytes32) external pure returns (uint256) {
    return 1;
  }

  // Simulate a source that returns no owner instead of reverting for a missing token.
  function ownerOf(uint256) external pure returns (address) {
    return address(0);
  }

  function setArchive(address candidate) external {
    archive = candidate;
  }
}
