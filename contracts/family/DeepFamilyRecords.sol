// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QueryPage} from "../libraries/QueryPage.sol";
import {NFTTypes} from "./NFTTypes.sol";

/// @dev The first twelve proxy storage slots, in their original order. Do not
/// append fields here. Later slots are declared by DeepFamily.
abstract contract DeepFamilyRecords {
  error InvalidBatchSize();

  struct PersonVersion {
    bytes32 personHash;
    bytes32 fatherHash;
    bytes32 motherHash;
    uint64 versionIndex;
    uint64 fatherVersionIndex;
    uint64 motherVersionIndex;
    uint64 endorsementCount;
    address addedBy;
    uint96 timestamp;
  }

  struct TokenRecord {
    bytes32 personHash;
    uint64 versionIndex;
    uint192 cumulativeEndorsementCount;
  }

  struct Endorsement {
    uint64 versionIndex;
    uint64 tokenId;
    uint64 listPosition; // One-based position in userEndorsedPersons.
  }

  struct ChildRef {
    bytes32 childHash;
    uint256 childVersionIndex;
  }

  mapping(bytes32 => PersonVersion[]) internal personVersions;
  uint256 public totalPersonsCount;
  mapping(bytes32 => mapping(bytes32 => bool)) public versionExists;
  mapping(bytes32 personHash => mapping(address endorser => Endorsement)) internal _endorsements;

  uint256 public tokenCounter;
  mapping(uint256 tokenId => TokenRecord) internal _tokens;
  mapping(uint256 tokenId => NFTTypes.NFTProfile) internal _nftProfiles;
  mapping(bytes32 personHash => uint256) public cumulativeDisclosureMaskByPerson;
  mapping(bytes32 personHash => mapping(uint256 versionIndex => uint256[])) internal _versionTokens;

  uint256 public protocolEndorsementFeeBps;
  mapping(bytes32 => mapping(uint256 => ChildRef[])) public childrenOf;
  mapping(address => bytes32[]) internal userEndorsedPersons;

  modifier boundedPage(uint256 count) {
    if (count > QueryPage.ACCOUNTS) revert InvalidBatchSize();
    _;
  }

  function childrenPage(
    bytes32 parentHash,
    uint256 versionIndex,
    uint256 start,
    uint256 count
  ) external view boundedPage(count) returns (ChildRef[] memory rows) {
    rows = new ChildRef[](count);
    for (uint256 i; i < count; ++i) rows[i] = childrenOf[parentHash][versionIndex][start + i];
  }

  function personVersionsPage(
    bytes32 personHash,
    uint256 start,
    uint256 count
  ) external view boundedPage(count) returns (PersonVersion[] memory rows) {
    rows = new PersonVersion[](count);
    for (uint256 i; i < count; ++i) rows[i] = personVersions[personHash][start + i];
  }

  function hasEndorser(
    bytes32 personHash,
    uint256 versionIndex,
    address[] calldata accounts
  ) external view boundedPage(accounts.length) returns (bool) {
    if (versionIndex == 0) return false;
    for (uint256 i; i < accounts.length; ++i) {
      if (_endorsements[personHash][accounts[i]].versionIndex == versionIndex) return true;
    }
    return false;
  }
}
