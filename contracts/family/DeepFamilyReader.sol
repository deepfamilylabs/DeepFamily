// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {FamilyReadCodec as Codec} from "../libraries/FamilyReadCodec.sol";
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
  error InvalidBatchResult();

  struct OwnedNFT {
    uint256 tokenId;
    bytes32 personHash;
    uint256 versionIndex;
    string fullName;
    string nickname;
    bool hasAvatar;
  }

  struct VersionSummary {
    bool exists;
    uint256 endorsementCount;
    uint256 latestTokenId;
    uint256 tokenCount;
    uint256 pinnedTokenId;
  }

  struct VersionOption {
    uint256 versionIndex;
    address addedBy;
    uint256 timestamp;
    uint256 endorsementCount;
    uint256 latestTokenId;
  }

  struct StorySummary {
    IDeepFamilyArchive.StoryState state;
    IDeepFamilyArchive.StoryRecordRef initial;
  }

  uint256 public constant MAX_PROFILE_PAGE_SIZE = QueryPage.PROFILES;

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
    // Probe the new selector before binding, even when the family has no records.
    try boundDeepFamily.packedStatsPage(bytes32(0), address(0), 0, 0) returns (
      uint256[] memory empty
    ) {
      if (empty.length != 0) revert InvalidDeepFamilyAddress();
    } catch {
      revert InvalidDeepFamilyAddress();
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
    _checkLength(tokenIds.length, page.resultLength);
    _checkLength(owners.length, page.resultLength);
    _checkLength(cumulativeEndorsementCounts.length, page.resultLength);
    return (
      tokenIds,
      owners,
      cumulativeEndorsementCounts,
      totalCount,
      page.hasMore,
      page.nextOffset
    );
  }

  function _checkLength(uint256 actual, uint256 expected) private pure {
    if (actual != expected) revert InvalidBatchResult();
  }

  function versionTokenAt(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 index
  )
    external
    view
    returns (uint256 tokenId, address tokenOwner, uint256 cumulativeEndorsementCount)
  {
    (uint256[] memory ids, address[] memory owners, uint256[] memory counts) = DEEP_FAMILY
      .versionTokensPage(personHash, versionIndex, index, 1);
    _checkLength(ids.length, 1);
    _checkLength(owners.length, 1);
    _checkLength(counts.length, 1);
    return (ids[0], owners[0], counts[0]);
  }

  function getVersionSummaries(
    Codec.VersionRef[] calldata versions,
    address viewer
  ) external view returns (VersionSummary[] memory results) {
    (results, ) = _versions(versions, viewer, false);
  }

  function getVersionDetailsBatch(
    Codec.VersionRef[] calldata versions,
    address viewer
  )
    external
    view
    returns (VersionSummary[] memory summaries, DeepFamilyRecords.PersonVersion[] memory records)
  {
    return _versions(versions, viewer, true);
  }

  function _versions(
    Codec.VersionRef[] calldata versions,
    address viewer,
    bool details
  )
    private
    view
    returns (VersionSummary[] memory summaries, DeepFamilyRecords.PersonVersion[] memory records)
  {
    if (versions.length > MAX_QUERY_PAGE_SIZE) revert PageSizeExceedsLimit();
    uint256[] memory words;
    uint256 exists;
    (words, exists, records) = DEEP_FAMILY.versionBatch(versions, viewer, details);
    _checkLength(words.length, versions.length);
    _checkLength(records.length, details ? versions.length : 0);
    summaries = new VersionSummary[](versions.length);
    for (uint256 i; i < versions.length; ++i) {
      VersionSummary memory row = summaries[i];
      row.exists = (exists >> i) & 1 != 0;
      (row.endorsementCount, row.latestTokenId, row.tokenCount, row.pinnedTokenId) = Codec.unpack(
        words[i]
      );
    }
  }

  /// @notice Submitters and mint state for one window. Pins do not affect mint state.
  function listVersionOptions(
    bytes32 personHash,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (VersionOption[] memory items, uint256 totalVersions, bool hasMore, uint256 nextOffset)
  {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    totalVersions = DEEP_FAMILY.personVersionsCount(personHash);
    PaginationResult memory page = _getPaginationParams(totalVersions, offset, limit);
    DeepFamilyRecords.PersonVersion[] memory records = DEEP_FAMILY.personVersionsPage(
      personHash,
      offset,
      page.resultLength
    );
    uint256[] memory words = DEEP_FAMILY.packedStatsPage(
      personHash,
      address(0),
      offset,
      page.resultLength
    );
    _checkLength(words.length, page.resultLength);
    _checkLength(records.length, page.resultLength);
    items = new VersionOption[](words.length);
    for (uint256 i; i < words.length; ++i) {
      DeepFamilyRecords.PersonVersion memory version = records[i];
      uint256 latest = Codec.second(words[i]);
      items[i] = VersionOption(
        version.versionIndex,
        version.addedBy,
        version.timestamp,
        version.endorsementCount,
        latest
      );
    }
    return (items, totalVersions, page.hasMore, page.nextOffset);
  }

  function getNFTProfile(uint256 tokenId) public view returns (NFTTypes.NFTProfile memory) {
    _requireOwned(tokenId);
    uint256[] memory ids = new uint256[](1);
    ids[0] = tokenId;
    return _profiles(ids)[0];
  }

  /// @notice Full immutable public fields only, without artwork or biography payloads.
  function getNFTProfiles(
    uint256[] calldata ids
  ) external view returns (NFTTypes.NFTProfile[] memory) {
    if (ids.length > MAX_PROFILE_PAGE_SIZE) revert PageSizeExceedsLimit();
    // Minted IDs are contiguous and there is no burn path.
    uint256 last = DEEP_FAMILY.tokenCounter();
    for (uint256 i; i < ids.length; ++i) {
      if (ids[i] == 0 || ids[i] > last) revert IERC721Errors.ERC721NonexistentToken(ids[i]);
    }
    return _profiles(ids);
  }

  function _profiles(
    uint256[] memory ids
  ) private view returns (NFTTypes.NFTProfile[] memory rows) {
    rows = abi.decode(DEEP_FAMILY.nftProfiles(ids, false), (NFTTypes.NFTProfile[]));
    _checkLength(rows.length, ids.length);
  }

  /// @notice The same enumeration as ERC721Enumerable. No image data or story is loaded.
  function listOwnedNFTs(
    address owner,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (OwnedNFT[] memory items, uint256 totalCount, bool hasMore, uint256 nextOffset)
  {
    uint256[] memory ids;
    (items, ids, totalCount, hasMore, nextOffset) = _owned(owner, offset, limit);
    NFTTypes.Presentation[] memory profiles = abi.decode(
      DEEP_FAMILY.nftProfiles(ids, true),
      (NFTTypes.Presentation[])
    );
    _checkLength(profiles.length, ids.length);
    for (uint256 i; i < ids.length; ++i) {
      items[i].fullName = profiles[i].fullName;
      items[i].nickname = profiles[i].nickname;
      items[i].hasAvatar = profiles[i].hasAvatar;
    }
  }

  /// @notice Recover ownership independently if an RPC cannot serve a profile.
  function listOwnedRecords(
    address owner,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (OwnedNFT[] memory items, uint256 totalCount, bool hasMore, uint256 nextOffset)
  {
    (items, , totalCount, hasMore, nextOffset) = _owned(owner, offset, limit);
  }

  function _owned(
    address owner,
    uint256 offset,
    uint256 limit
  )
    private
    view
    returns (
      OwnedNFT[] memory items,
      uint256[] memory ids,
      uint256 totalCount,
      bool hasMore,
      uint256 nextOffset
    )
  {
    if (limit > MAX_PROFILE_PAGE_SIZE) revert PageSizeExceedsLimit();
    totalCount = DEEP_FAMILY.balanceOf(owner);
    PaginationResult memory page = _getPaginationParams(totalCount, offset, limit);
    (bytes32[] memory hashes, uint256[] memory words) = DEEP_FAMILY.ownedTokensPage(
      owner,
      offset,
      page.resultLength
    );
    _checkLength(words.length, page.resultLength);
    _checkLength(hashes.length, page.resultLength);
    items = new OwnedNFT[](words.length);
    ids = new uint256[](words.length);
    for (uint256 i; i < words.length; ++i) {
      ids[i] = Codec.first(words[i]);
      items[i].versionIndex = Codec.second(words[i]);
      items[i].tokenId = ids[i];
      items[i].personHash = hashes[i];
    }
    return (items, ids, totalCount, page.hasMore, page.nextOffset);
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
    profile = getNFTProfile(tokenId);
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

  /// @notice Read Archive totals and record zero together. An empty Archive has no initial record.
  /// @dev Only the reserved schema identifies a biography. No record payloads are loaded here.
  function getStorySummaries(
    uint256[] calldata tokenIds
  ) external view returns (StorySummary[] memory rows) {
    if (tokenIds.length > MAX_STORY_PAGE_SIZE) revert PageSizeExceedsLimit();
    rows = new StorySummary[](tokenIds.length);
    for (uint256 i; i < tokenIds.length; ++i) {
      uint256 id = tokenIds[i];
      _requireOwned(id);
      rows[i].state = ARCHIVE.storyState(id);
      if (rows[i].state.totalRecords != 0) rows[i].initial = ARCHIVE.storyRecordRef(id, 0);
    }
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
    uint256[] memory rows = DEEP_FAMILY.packedStatsPage(
      personHash,
      msg.sender,
      page.startIndex,
      page.resultLength
    );
    _checkLength(rows.length, page.resultLength);
    for (uint256 i; i < rows.length; ++i) {
      versionIndices[i] = page.startIndex + i + 1;
      (endorsementCounts[i], latestTokenIds[i], tokenCounts[i], pinnedTokenIds[i]) = Codec.unpack(
        rows[i]
      );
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

    versionIndices = new uint256[](page.resultLength);
    endorsementCounts = new uint256[](page.resultLength);
    latestTokenIds = new uint256[](page.resultLength);
    // Decode in place into the final ID array to avoid a second page allocation.
    (personHashes, endorsedTokenIds) = DEEP_FAMILY.packedEndorsementsPage(
      user,
      page.startIndex,
      page.resultLength
    );
    _checkLength(personHashes.length, page.resultLength);
    _checkLength(endorsedTokenIds.length, page.resultLength);
    for (uint256 i; i < personHashes.length; ++i) {
      (versionIndices[i], endorsementCounts[i], latestTokenIds[i], endorsedTokenIds[i]) = Codec
        .unpack(endorsedTokenIds[i]);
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

    uint256 endIndex = limit < totalCount - offset ? offset + limit : totalCount;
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
