// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC721EnumerableUpgradeable} from "@openzeppelin/contracts-upgradeable/token/ERC721/extensions/ERC721EnumerableUpgradeable.sol";
import {FamilyReadCodec as Codec} from "../libraries/FamilyReadCodec.sol";
import {QueryPage} from "../libraries/QueryPage.sol";
import {DeepFamilyRecords} from "./DeepFamilyRecords.sol";
import {FamilyLogicLib} from "./FamilyLogicLib.sol";

/// @dev Storage accessors inherited by the proxy implementation. Pages are exact
/// slices. DeepFamilyReader validates requests, chooses windows and decodes rows.
/// Keep loops here so each batch crosses the proxy boundary only once.
abstract contract DeepFamilyReads is ERC721EnumerableUpgradeable, DeepFamilyRecords {
  error InvalidBatchSize();

  struct VersionToken {
    uint256 tokenId;
    address owner;
    uint256 cumulativeEndorsementCount;
  }

  modifier boundedPage(uint256 count) {
    if (count > QueryPage.ACCOUNTS) revert InvalidBatchSize();
    _;
  }

  // Access later proxy slots without moving their declarations or calling back through the proxy.
  function _trustedList(
    bytes32 personHash,
    uint256 versionIndex
  ) internal view virtual returns (address[] storage);

  function _viewerPin(
    bytes32 personHash,
    uint256 versionIndex,
    address viewer
  ) internal view virtual returns (uint256);

  function childrenPage(
    bytes32 parentHash,
    uint256 versionIndex,
    uint256 start,
    uint256 count
  ) external view boundedPage(count) returns (ChildRef[] memory rows) {
    rows = new ChildRef[](count);
    ChildRef[] storage list = childrenOf[parentHash][versionIndex];
    for (uint256 i; i < count; ++i) rows[i] = list[start + i];
  }

  function personVersionsPage(
    bytes32 personHash,
    uint256 start,
    uint256 count
  ) external view boundedPage(count) returns (PersonVersion[] memory rows) {
    rows = new PersonVersion[](count);
    PersonVersion[] storage list = personVersions[personHash];
    for (uint256 i; i < count; ++i) rows[i] = list[start + i];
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

  /// @notice Active endorsement target. Version zero means none, token zero selects the contributor.
  function endorsementOf(
    bytes32 personHash,
    address endorser
  ) external view returns (uint256 versionIndex, uint256 tokenId) {
    Endorsement storage endorsement = _endorsements[personHash][endorser];
    return (endorsement.versionIndex, endorsement.tokenId);
  }

  /// @notice Cumulative endorsements include repeat selections.
  function tokenRecord(
    uint256 tokenId
  )
    external
    view
    returns (bytes32 personHash, uint256 versionIndex, uint256 cumulativeEndorsementCount)
  {
    TokenRecord storage record = _tokens[tokenId];
    return (record.personHash, record.versionIndex, record.cumulativeEndorsementCount);
  }

  function versionTokenSummary(
    bytes32 personHash,
    uint256 versionIndex
  ) public view returns (uint256 latestTokenId, uint256 tokenCount) {
    uint256[] storage tokenIds = _versionTokens[personHash][versionIndex];
    tokenCount = tokenIds.length;
    if (tokenCount != 0) latestTokenId = tokenIds[tokenCount - 1];
  }

  function personVersionsCount(bytes32 personHash) external view returns (uint256) {
    return personVersions[personHash].length;
  }

  function personVersionAt(
    bytes32 personHash,
    uint256 arrayIndex
  ) external view returns (PersonVersion memory) {
    return personVersions[personHash][arrayIndex];
  }

  function childrenCount(
    bytes32 parentHash,
    uint256 parentVersionIndex
  ) external view returns (uint256) {
    return childrenOf[parentHash][parentVersionIndex].length;
  }

  function userEndorsedPersonsCount(address user) external view returns (uint256) {
    return userEndorsedPersons[user].length;
  }

  function trustedEndorsersCount(
    bytes32 personHash,
    uint256 versionIndex
  ) external view returns (uint256) {
    return _trustedList(personHash, versionIndex).length;
  }

  function trustedEndorsersPage(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 start,
    uint256 count
  ) external view boundedPage(count) returns (address[] memory accounts) {
    accounts = new address[](count);
    address[] storage list = _trustedList(personHash, versionIndex);
    for (uint256 i; i < count; ++i) accounts[i] = list[start + i];
  }

  /// @dev Raw storage columns only. The Reader decodes the checked 64-bit lanes.
  function _packedVersionFields(
    bytes32 personHash,
    uint256 versionIndex,
    address viewer,
    uint64 endorsements
  ) private view returns (uint256) {
    (uint256 latest, uint256 count) = versionTokenSummary(personHash, versionIndex);
    return
      Codec.pack(
        endorsements,
        latest,
        count,
        viewer == address(0) ? 0 : _viewerPin(personHash, versionIndex, viewer)
      );
  }

  function packedStatsPage(
    bytes32 personHash,
    address viewer,
    uint256 start,
    uint256 count
  ) external view boundedPage(count) returns (uint256[] memory rows) {
    rows = new uint256[](count);
    PersonVersion[] storage versions = personVersions[personHash];
    for (uint256 i; i < count; ++i) {
      uint256 index = start + i;
      rows[i] = _packedVersionFields(
        personHash,
        index + 1,
        viewer,
        versions[index].endorsementCount
      );
    }
  }

  /// @dev Two hashes per reference. A set bit distinguishes a parentless record
  /// from a missing one. Skip the full version, token and pin storage reads.
  function parentLinkRecords(
    Codec.VersionRef[] calldata refs
  ) external view boundedPage(refs.length) returns (bytes32[] memory hashes, uint256 exists) {
    // boundedPage caps the input at 200 pairs.
    hashes = new bytes32[](refs.length << 1);
    for (uint256 i; i < refs.length; ++i) {
      PersonVersion[] storage versions = personVersions[refs[i].personHash];
      uint256 index = refs[i].versionIndex;
      if (index == 0 || index > versions.length) continue;
      PersonVersion storage v = versions[index - 1];
      exists |= uint256(1) << i;
      uint256 offset = i << 1;
      hashes[offset] = v.fatherHash;
      hashes[offset | 1] = v.motherHash;
    }
  }

  /// @dev A bit in exists distinguishes missing versions from existing, empty versions.
  /// QueryPage.ACCOUNTS fits in a word. Request full records only for relationship queries.
  function versionBatch(
    Codec.VersionRef[] calldata refs,
    address viewer,
    bool details
  )
    external
    view
    boundedPage(refs.length)
    returns (uint256[] memory stats, uint256 exists, PersonVersion[] memory versions)
  {
    stats = new uint256[](refs.length);
    versions = new PersonVersion[](details ? refs.length : 0);
    for (uint256 i; i < refs.length; ++i) {
      bytes32 personHash = refs[i].personHash;
      uint256 versionIndex = refs[i].versionIndex;
      PersonVersion[] storage list = personVersions[personHash];
      if (versionIndex == 0 || versionIndex > list.length) continue;
      PersonVersion storage row = list[versionIndex - 1];
      exists |= uint256(1) << i;
      stats[i] = _packedVersionFields(personHash, versionIndex, viewer, row.endorsementCount);
      if (details) versions[i] = row;
    }
  }

  function packedEndorsementsPage(
    address user,
    uint256 start,
    uint256 count
  ) external view boundedPage(count) returns (bytes32[] memory hashes, uint256[] memory words) {
    hashes = new bytes32[](count);
    words = new uint256[](count);
    bytes32[] storage list = userEndorsedPersons[user];
    for (uint256 i; i < count; ++i) {
      bytes32 personHash = list[start + i];
      Endorsement storage target = _endorsements[personHash][user];
      uint256 versionIndex = target.versionIndex;
      (uint256 latest, ) = versionTokenSummary(personHash, versionIndex);
      hashes[i] = personHash;
      words[i] = Codec.pack(
        versionIndex,
        personVersions[personHash][versionIndex - 1].endorsementCount,
        latest,
        target.tokenId
      );
    }
  }

  function versionTokenRecordsPage(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 start,
    uint256 count
  ) external view boundedPage(count) returns (VersionToken[] memory items) {
    items = new VersionToken[](count);
    uint256[] storage list = _versionTokens[personHash][versionIndex];
    for (uint256 i; i < count; ++i) {
      uint256 id = list[start + i];
      VersionToken memory item = items[i];
      item.tokenId = id;
      item.owner = ownerOf(id);
      item.cumulativeEndorsementCount = _tokens[id].cumulativeEndorsementCount;
    }
  }

  function ownedTokensPage(
    address account,
    uint256 start,
    uint256 count
  ) external view returns (bytes32[] memory hashes, uint256[] memory words) {
    if (count > QueryPage.PROFILES) revert InvalidBatchSize();
    hashes = new bytes32[](count);
    words = new uint256[](count);
    for (uint256 i; i < count; ++i) {
      uint256 id = tokenOfOwnerByIndex(account, start + i);
      TokenRecord storage record = _tokens[id];
      hashes[i] = record.personHash;
      words[i] = Codec.pack(id, record.versionIndex, 0, 0);
    }
  }

  /// @dev The statically linked library encodes either Presentation[] or NFTProfile[].
  /// Only the Reader needs the dynamic tuple decoder.
  function nftProfiles(uint256[] calldata ids, bool compact) external view returns (bytes memory) {
    if (ids.length > QueryPage.PROFILES) revert InvalidBatchSize();
    return FamilyLogicLib.readProfiles(_nftProfiles, ids, compact);
  }
}
