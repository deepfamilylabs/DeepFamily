// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QueryPage} from "../libraries/QueryPage.sol";
import {FamilyBound} from "./FamilyBound.sol";
import {NFTTypes} from "./NFTTypes.sol";
import {DeepFamilyRecords} from "./DeepFamilyRecords.sol";
import {DeepFamily} from "./DeepFamily.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ERC165Checker} from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";

contract DeepFamilyReader {
  error InvalidDeepFamilyAddress();
  error InvalidArchiveAddress();
  error ArchiveBindingMismatch();
  error InvalidPersonHash();
  error InvalidVersionIndex();
  error RecordIndexOutOfRange();
  error PageSizeExceedsLimit();

  struct PaginationResult {
    uint256 startIndex;
    uint256 resultLength;
    uint256 nextOffset;
    bool hasMore;
  }

  struct VersionTokenSummary {
    uint256 latestTokenId;
    uint256 tokenCount;
  }

  uint256 public constant MAX_QUERY_PAGE_SIZE = QueryPage.ACCOUNTS;
  DeepFamily public immutable DEEP_FAMILY;
  uint256 public constant MAX_STORY_PAGE_SIZE = QueryPage.STORIES;
  IDeepFamilyArchive public immutable ARCHIVE;

  constructor(address deepFamily) {
    if (deepFamily == address(0) || deepFamily.code.length == 0) {
      revert InvalidDeepFamilyAddress();
    }

    DeepFamily boundDeepFamily = DeepFamily(payable(deepFamily));
    address archive = _configuredArchive(boundDeepFamily);
    if (
      archive == address(0) ||
      archive.code.length == 0 ||
      !ERC165Checker.supportsInterface(archive, type(IDeepFamilyArchive).interfaceId)
    ) {
      revert InvalidArchiveAddress();
    }
    IDeepFamilyArchive boundArchive = IDeepFamilyArchive(archive);
    try FamilyBound(archive).DEEP_FAMILY() returns (address bound) {
      if (bound != deepFamily) revert ArchiveBindingMismatch();
    } catch {
      revert InvalidArchiveAddress();
    }
    try boundArchive.archiveKind() returns (bytes32 kind) {
      if (kind != keccak256("deepfamily.archive.v1")) revert InvalidArchiveAddress();
    } catch {
      revert InvalidArchiveAddress();
    }
    DEEP_FAMILY = boundDeepFamily;
    ARCHIVE = boundArchive;
  }

  function _configuredArchive(DeepFamily family) private view returns (address) {
    try family.archive() returns (address configuredArchive) {
      return configuredArchive;
    } catch {
      revert InvalidDeepFamilyAddress();
    }
  }

  /// @notice The pin belongs to the caller. Use the viewer's address as the eth_call sender.
  function getVersionDetails(
    bytes32 personHash,
    uint256 versionIndex
  )
    external
    view
    returns (
      DeepFamilyRecords.PersonVersion memory version,
      uint256 latestTokenId,
      uint256 tokenCount,
      uint256 pinnedTokenId
    )
  {
    _validateVersion(personHash, versionIndex);
    version = DEEP_FAMILY.personVersionAt(personHash, versionIndex - 1);
    VersionTokenSummary memory tokens = _versionTokens(personHash, versionIndex);
    latestTokenId = tokens.latestTokenId;
    tokenCount = tokens.tokenCount;
    pinnedTokenId = _callerPin(personHash, versionIndex);
  }

  function listVersionTokens(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (
      uint256[] memory tokenIds,
      address[] memory owners,
      uint256[] memory cumulativeEndorsementCounts,
      uint256 totalCount,
      bool hasMore,
      uint256 nextOffset
    )
  {
    _validateVersion(personHash, versionIndex);
    totalCount = _versionTokens(personHash, versionIndex).tokenCount;
    PaginationResult memory page = _getPaginationParams(totalCount, offset, limit);
    (tokenIds, owners, cumulativeEndorsementCounts) = DEEP_FAMILY.versionTokensPage(
      personHash,
      versionIndex,
      page.startIndex,
      page.resultLength
    );
    return (
      tokenIds,
      owners,
      cumulativeEndorsementCounts,
      totalCount,
      page.hasMore,
      page.nextOffset
    );
  }

  function getNFTDetails(
    uint256 tokenId
  )
    external
    view
    returns (
      DeepFamilyRecords.PersonVersion memory version,
      NFTTypes.NFTProfile memory profile,
      uint256 cumulativeEndorsementCount
    )
  {
    // Validate token existence first. Artwork is fetched separately via tokenURI.
    profile = DEEP_FAMILY.getNFTProfile(tokenId);
    bytes32 personHash;
    uint256 versionIndex;
    (personHash, versionIndex, cumulativeEndorsementCount) = DEEP_FAMILY.tokenRecord(tokenId);
    version = DEEP_FAMILY.personVersionAt(personHash, versionIndex - 1);
  }

  function getStoryState(
    uint256 tokenId
  ) external view returns (IDeepFamilyArchive.StoryState memory state) {
    _requireOwned(tokenId);
    return ARCHIVE.storyState(tokenId);
  }

  function getStoryRecordRef(
    uint256 tokenId,
    uint64 index
  ) external view returns (IDeepFamilyArchive.StoryRecordRef memory record) {
    _requireOwned(tokenId);
    if (index >= ARCHIVE.storyState(tokenId).totalRecords) revert RecordIndexOutOfRange();
    return ARCHIVE.storyRecordRef(tokenId, index);
  }

  function listChildren(
    bytes32 parentHash,
    uint256 parentVersionIndex,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (
      bytes32[] memory childHashes,
      uint256[] memory childVersionIndices,
      uint256 totalCount,
      bool hasMore,
      uint256 nextOffset
    )
  {
    if (parentHash == bytes32(0)) revert InvalidPersonHash();
    if (parentVersionIndex > DEEP_FAMILY.personVersionsCount(parentHash)) {
      revert InvalidVersionIndex();
    }

    totalCount = DEEP_FAMILY.childrenCount(parentHash, parentVersionIndex);
    PaginationResult memory page = _getPaginationParams(totalCount, offset, limit);

    childHashes = new bytes32[](page.resultLength);
    childVersionIndices = new uint256[](page.resultLength);
    DeepFamilyRecords.ChildRef[] memory rows = DEEP_FAMILY.childrenPage(
      parentHash,
      parentVersionIndex,
      page.startIndex,
      page.resultLength
    );
    for (uint256 i; i < page.resultLength; ++i) {
      childHashes[i] = rows[i].childHash;
      childVersionIndices[i] = rows[i].childVersionIndex;
    }
    return (childHashes, childVersionIndices, totalCount, page.hasMore, page.nextOffset);
  }

  function listPersonVersions(
    bytes32 personHash,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (
      DeepFamilyRecords.PersonVersion[] memory versions,
      uint256 totalVersions,
      bool hasMore,
      uint256 nextOffset
    )
  {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    totalVersions = DEEP_FAMILY.personVersionsCount(personHash);
    PaginationResult memory page = _getPaginationParams(totalVersions, offset, limit);

    versions = DEEP_FAMILY.personVersionsPage(personHash, page.startIndex, page.resultLength);
    return (versions, totalVersions, page.hasMore, page.nextOffset);
  }

  function listVersionEndorsements(
    bytes32 personHash,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (
      uint256[] memory versionIndices,
      uint256[] memory endorsementCounts,
      uint256[] memory latestTokenIds,
      uint256 totalVersions,
      bool hasMore,
      uint256 nextOffset,
      uint256[] memory tokenCounts,
      uint256[] memory pinnedTokenIds
    )
  {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    totalVersions = DEEP_FAMILY.personVersionsCount(personHash);
    PaginationResult memory page = _getPaginationParams(totalVersions, offset, limit);

    versionIndices = new uint256[](page.resultLength);
    endorsementCounts = new uint256[](page.resultLength);
    latestTokenIds = new uint256[](page.resultLength);
    tokenCounts = new uint256[](page.resultLength);
    pinnedTokenIds = new uint256[](page.resultLength);
    DeepFamily.VersionStats[] memory rows = DEEP_FAMILY.versionStatsPage(
      personHash,
      msg.sender,
      page.startIndex,
      page.resultLength
    );
    for (uint256 i; i < page.resultLength; ++i) {
      versionIndices[i] = page.startIndex + i + 1;
      endorsementCounts[i] = rows[i].endorsementCount;
      latestTokenIds[i] = rows[i].latestTokenId;
      tokenCounts[i] = rows[i].tokenCount;
      pinnedTokenIds[i] = rows[i].pinnedTokenId;
    }
    return (
      versionIndices,
      endorsementCounts,
      latestTokenIds,
      totalVersions,
      page.hasMore,
      page.nextOffset,
      tokenCounts,
      pinnedTokenIds
    );
  }

  function listUserEndorsements(
    address user,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (
      bytes32[] memory personHashes,
      uint256[] memory versionIndices,
      uint256[] memory endorsementCounts,
      uint256[] memory latestTokenIds,
      uint256[] memory endorsedTokenIds,
      uint256 totalCount,
      bool hasMore,
      uint256 nextOffset
    )
  {
    totalCount = DEEP_FAMILY.userEndorsedPersonsCount(user);
    PaginationResult memory page = _getPaginationParams(totalCount, offset, limit);

    personHashes = new bytes32[](page.resultLength);
    versionIndices = new uint256[](page.resultLength);
    endorsementCounts = new uint256[](page.resultLength);
    latestTokenIds = new uint256[](page.resultLength);
    endorsedTokenIds = new uint256[](page.resultLength);
    DeepFamily.UserEndorsement[] memory rows = DEEP_FAMILY.userEndorsementsPage(
      user,
      page.startIndex,
      page.resultLength
    );
    for (uint256 i; i < page.resultLength; ++i) {
      DeepFamily.UserEndorsement memory item = rows[i];
      personHashes[i] = item.personHash;
      versionIndices[i] = item.versionIndex;
      endorsementCounts[i] = item.endorsementCount;
      latestTokenIds[i] = item.latestTokenId;
      endorsedTokenIds[i] = item.endorsedTokenId;
    }
    return (
      personHashes,
      versionIndices,
      endorsementCounts,
      latestTokenIds,
      endorsedTokenIds,
      totalCount,
      page.hasMore,
      page.nextOffset
    );
  }

  function listTrustedEndorsers(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (address[] memory accounts, uint256 totalCount, bool hasMore, uint256 nextOffset)
  {
    _validateVersion(personHash, versionIndex);
    totalCount = DEEP_FAMILY.trustedEndorsersCount(personHash, versionIndex);
    PaginationResult memory page = _getPaginationParams(totalCount, offset, limit);

    accounts = DEEP_FAMILY.trustedEndorsersPage(
      personHash,
      versionIndex,
      page.startIndex,
      page.resultLength
    );
    return (accounts, totalCount, page.hasMore, page.nextOffset);
  }

  function isVersionEndorsedByAny(
    bytes32 personHash,
    uint256 versionIndex,
    address[] calldata accounts
  ) external view returns (bool) {
    _validateVersion(personHash, versionIndex);
    if (accounts.length > MAX_QUERY_PAGE_SIZE) revert PageSizeExceedsLimit();
    return DEEP_FAMILY.hasEndorser(personHash, versionIndex, accounts);
  }

  function listStoryRecords(
    uint256 tokenId,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (
      IDeepFamilyArchive.StoryRecordRef[] memory records,
      uint256 totalRecords,
      bool hasMore,
      uint256 nextOffset
    )
  {
    _requireOwned(tokenId);
    if (limit > MAX_STORY_PAGE_SIZE) revert PageSizeExceedsLimit();
    totalRecords = ARCHIVE.storyState(tokenId).totalRecords;
    PaginationResult memory page = _getPaginationParams(totalRecords, offset, limit);
    records = ARCHIVE.storyRecordsPage(tokenId, uint64(page.startIndex), page.resultLength);
    return (records, totalRecords, page.hasMore, page.nextOffset);
  }

  function _getPaginationParams(
    uint256 totalCount,
    uint256 offset,
    uint256 limit
  ) internal pure returns (PaginationResult memory result) {
    if (limit > MAX_QUERY_PAGE_SIZE) revert PageSizeExceedsLimit();
    if (limit == 0 || offset >= totalCount) {
      return
        PaginationResult({
          startIndex: offset,
          resultLength: 0,
          nextOffset: offset >= totalCount ? totalCount : offset,
          hasMore: false
        });
    }

    uint256 endIndex = offset + limit;
    if (endIndex > totalCount) endIndex = totalCount;
    return
      PaginationResult({
        startIndex: offset,
        resultLength: endIndex - offset,
        nextOffset: endIndex,
        hasMore: endIndex < totalCount
      });
  }

  function _validateVersion(bytes32 personHash, uint256 versionIndex) internal view {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    if (versionIndex == 0 || versionIndex > DEEP_FAMILY.personVersionsCount(personHash)) {
      revert InvalidVersionIndex();
    }
  }

  function _callerPin(bytes32 personHash, uint256 versionIndex) private view returns (uint256) {
    return
      msg.sender == address(0)
        ? 0
        : DEEP_FAMILY.pinnedTokenIdOf(personHash, versionIndex, msg.sender);
  }

  function _requireOwned(uint256 tokenId) internal view {
    if (DEEP_FAMILY.ownerOf(tokenId) == address(0)) {
      revert IERC721Errors.ERC721NonexistentToken(tokenId);
    }
  }

  function _versionTokens(
    bytes32 personHash,
    uint256 versionIndex
  ) private view returns (VersionTokenSummary memory tokens) {
    (tokens.latestTokenId, tokens.tokenCount) = DEEP_FAMILY.versionTokenSummary(
      personHash,
      versionIndex
    );
  }
}
