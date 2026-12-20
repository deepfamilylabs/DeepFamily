// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {NFTTypes} from "./NFTTypes.sol";

/// @dev The first twelve proxy storage slots, in their original order. Do not
/// append fields here. Later slots are declared by DeepFamily.
abstract contract DeepFamilyRecords {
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
}
