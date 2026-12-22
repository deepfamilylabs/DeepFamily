// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {DeepFamilyReads} from "../family/DeepFamilyReads.sol";
import {DeepFamilyRecords} from "../family/DeepFamilyRecords.sol";
import {FamilyReadCodec as Codec} from "../libraries/FamilyReadCodec.sol";

contract MutableArchiveSourceMock {
  error InvalidBatchSize();
  address public archive;
  bool public outdated;
  bool public missingLinks;
  uint256 public existing;

  function markOutdated() external {
    outdated = true;
  }

  function disableLinks() external {
    missingLinks = true;
  }

  // An existence bitmap that is independent of the requested versions.
  function setExisting(uint256 bitmap) external {
    existing = bitmap;
  }

  function parentLinkRecords(
    Codec.VersionRef[] calldata
  ) external view returns (bytes32[] memory, uint256) {
    if (missingLinks) revert InvalidBatchSize();
    return (new bytes32[](0), existing);
  }

  function versionBatch(
    Codec.VersionRef[] calldata,
    address,
    bool
  ) external view returns (uint256[] memory, uint256, DeepFamilyRecords.PersonVersion[] memory) {
    return (new uint256[](0), existing, new DeepFamilyRecords.PersonVersion[](0));
  }

  function versionTokenRecordsPage(
    bytes32,
    uint256,
    uint256,
    uint256
  ) external pure returns (DeepFamilyReads.VersionToken[] memory) {
    return new DeepFamilyReads.VersionToken[](0);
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

  // Inconsistent summaries in both directions, even for an empty page.
  function versionTokenSummary(bytes32, uint256) external view returns (uint256, uint256) {
    if (outdated) return (0, 1);
    return (1, 0);
  }

  // A token without an active endorsement version is invalid.
  function endorsementOf(bytes32, address) external pure returns (uint256, uint256) {
    return (0, 1);
  }

  function tokenCounter() external pure returns (uint256) {
    return 0;
  }

  // Simulate a source that returns no owner instead of reverting for a missing token.
  function ownerOf(uint256) external pure returns (address) {
    return address(0);
  }

  function setArchive(address candidate) external {
    archive = candidate;
  }
}
