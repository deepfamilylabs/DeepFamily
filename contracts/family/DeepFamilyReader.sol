// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {FamilyReadCodec as Codec} from "../libraries/FamilyReadCodec.sol";
import {QueryPage} from "../libraries/QueryPage.sol";
import {FamilyBound} from "./FamilyBound.sol";
import {NFTTypes} from "./NFTTypes.sol";
import {DeepFamilyReads} from "./DeepFamilyReads.sol";
import {DeepFamilyRecords} from "./DeepFamilyRecords.sol";
import {DeepFamily} from "./DeepFamily.sol";
import {IDeepFamilyLineageIndex} from "../interfaces/IDeepFamilyLineageIndex.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {IDeepFamilyArchiveSummaries} from "../interfaces/IDeepFamilyArchiveSummaries.sol";
import {Panic} from "@openzeppelin/contracts/utils/Panic.sol";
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

  struct VersionStats {
    uint256 versionIndex;
    uint256 endorsementCount;
    uint256 latestTokenId;
    uint256 tokenCount;
    uint256 pinnedTokenId;
  }

  struct UserEndorsement {
    bytes32 personHash;
    uint256 versionIndex;
    uint256 endorsementCount;
    uint256 latestTokenId;
    uint256 endorsedTokenId;
  }

  struct VersionOption {
    uint256 versionIndex;
    address addedBy;
    uint256 timestamp;
    uint256 endorsementCount;
    uint256 latestTokenId;
  }

  uint256 public constant MAX_PROFILE_PAGE_SIZE = QueryPage.PROFILES;

  struct PaginationResult {
    uint256 startIndex;
    uint256 resultLength;
    uint256 nextOffset;
    bool hasMore;
  }

  struct VersionLink {
    bytes32 personHash;
    uint256 versionIndex;
    bytes32 fatherHash;
    bytes32 motherHash;
  }

  uint256 public constant MAX_QUERY_PAGE_SIZE = QueryPage.ACCOUNTS;
  DeepFamily public immutable DEEP_FAMILY;
  uint256 public constant MAX_STORY_PAGE_SIZE = QueryPage.STORIES;
  IDeepFamilyArchiveSummaries public immutable ARCHIVE;

  constructor(address deepFamily) {
    if (deepFamily == address(0) || deepFamily.code.length == 0) {
      revert InvalidDeepFamilyAddress();
    }

    DeepFamily boundDeepFamily = DeepFamily(payable(deepFamily));
    address archive = _configuredArchive(boundDeepFamily);
    if (
      archive == address(0) ||
      archive.code.length == 0 ||
      !ERC165Checker.supportsInterface(archive, type(IDeepFamilyArchive).interfaceId) ||
      !ERC165Checker.supportsERC165InterfaceUnchecked(
        archive,
        type(IDeepFamilyArchiveSummaries).interfaceId
      )
    ) {
      revert InvalidArchiveAddress();
    }
    IDeepFamilyArchiveSummaries boundArchive = IDeepFamilyArchiveSummaries(archive);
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
    // Probe the required storage selectors before binding, even when the family has no records.
    try boundDeepFamily.packedStatsPage(bytes32(0), address(0), 0, 0) returns (
      uint256[] memory empty
    ) {
      if (empty.length != 0) revert InvalidDeepFamilyAddress();
    } catch {
      revert InvalidDeepFamilyAddress();
    }
    try boundDeepFamily.parentLinkRecords(new Codec.VersionRef[](0)) returns (
      bytes32[] memory hashes,
      uint256 exists
    ) {
      if (hashes.length != 0 || exists != 0) revert InvalidDeepFamilyAddress();
    } catch {
      revert InvalidDeepFamilyAddress();
    }
    try boundDeepFamily.versionTokenRecordsPage(bytes32(0), 0, 0, 0) returns (
      DeepFamilyReads.VersionToken[] memory empty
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

  /// @notice A zero viewer requests public fields without a pin.
  function getVersionDetails(
    bytes32 personHash,
    uint256 versionIndex,
    address viewer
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
    _validateVersionRef(personHash, versionIndex);
    // The array access already checks the upper bound. Preserve the Reader error
    // without a separate count call on every successful request.
    try DEEP_FAMILY.personVersionAt(personHash, versionIndex - 1) returns (
      DeepFamilyRecords.PersonVersion memory row
    ) {
      version = row;
    } catch Panic(uint256 code) {
      if (code == Panic.ARRAY_OUT_OF_BOUNDS) revert InvalidVersionIndex();
      Panic.panic(code);
    }
    (latestTokenId, tokenCount) = DEEP_FAMILY.versionTokenSummary(personHash, versionIndex);
    if (viewer != address(0))
      pinnedTokenId = DEEP_FAMILY.pinnedTokenIdOf(personHash, versionIndex, viewer);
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
      DeepFamilyReads.VersionToken[] memory items,
      uint256 totalCount,
      bool hasMore,
      uint256 nextOffset
    )
  {
    _validateVersionRef(personHash, versionIndex);
    uint256 latestTokenId;
    (latestTokenId, totalCount) = DEEP_FAMILY.versionTokenSummary(personHash, versionIndex);
    // Token IDs start at one. Only an empty mint history has no latest ID.
    if ((totalCount > 0) != (latestTokenId > 0)) revert InvalidBatchResult();
    // Minting requires an existing version. Only an empty history is ambiguous.
    if (totalCount == 0 && versionIndex > DEEP_FAMILY.personVersionsCount(personHash)) {
      revert InvalidVersionIndex();
    }
    PaginationResult memory page = _getPaginationParams(totalCount, offset, limit);
    if (page.resultLength != 0) {
      items = DEEP_FAMILY.versionTokenRecordsPage(
        personHash,
        versionIndex,
        page.startIndex,
        page.resultLength
      );
      _checkLength(items.length, page.resultLength);
    }
    return (items, totalCount, page.hasMore, page.nextOffset);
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
    _validateVersionRef(personHash, versionIndex);
    try DEEP_FAMILY.versionTokenRecordsPage(personHash, versionIndex, index, 1) returns (
      DeepFamilyReads.VersionToken[] memory items
    ) {
      _checkLength(items.length, 1);
      return (items[0].tokenId, items[0].owner, items[0].cumulativeEndorsementCount);
    } catch Panic(uint256 code) {
      if (code != Panic.ARRAY_OUT_OF_BOUNDS) Panic.panic(code);
      // Distinguish a missing version from an invalid mint index only on failure.
      _validateVersion(personHash, versionIndex);
      revert RecordIndexOutOfRange();
    }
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
    if (exists >> versions.length != 0) revert InvalidBatchResult();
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
    if (page.resultLength != 0) {
      DeepFamilyRecords.PersonVersion[] memory records = DEEP_FAMILY.personVersionsPage(
        personHash,
        page.startIndex,
        page.resultLength
      );
      uint256[] memory words = DEEP_FAMILY.packedStatsPage(
        personHash,
        address(0),
        page.startIndex,
        page.resultLength
      );
      _checkLength(words.length, page.resultLength);
      _checkLength(records.length, page.resultLength);
      items = new VersionOption[](words.length);
      for (uint256 i; i < words.length; ++i) {
        DeepFamilyRecords.PersonVersion memory version = records[i];
        VersionOption memory item = items[i];
        item.versionIndex = version.versionIndex;
        item.addedBy = version.addedBy;
        item.timestamp = version.timestamp;
        item.endorsementCount = version.endorsementCount;
        item.latestTokenId = Codec.second(words[i]);
      }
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
    _validateTokenIds(ids, MAX_PROFILE_PAGE_SIZE);
    return _profiles(ids);
  }

  /// @dev Minted IDs are contiguous from 1 and there is no burn path.
  function _validateTokenIds(uint256[] calldata ids, uint256 cap) private view {
    if (ids.length > cap) revert PageSizeExceedsLimit();
    if (ids.length == 0) return;
    uint256 last = DEEP_FAMILY.tokenCounter();
    for (uint256 i; i < ids.length; ++i) {
      if (ids[i] == 0 || ids[i] > last) revert IERC721Errors.ERC721NonexistentToken(ids[i]);
    }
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
    if (ids.length != 0) {
      NFTTypes.Presentation[] memory profiles = abi.decode(
        DEEP_FAMILY.nftProfiles(ids, true),
        (NFTTypes.Presentation[])
      );
      _checkLength(profiles.length, ids.length);
      for (uint256 i; i < ids.length; ++i) {
        OwnedNFT memory item = items[i];
        NFTTypes.Presentation memory profile = profiles[i];
        item.fullName = profile.fullName;
        item.nickname = profile.nickname;
        item.hasAvatar = profile.hasAvatar;
      }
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
    if (page.resultLength != 0) {
      (bytes32[] memory hashes, uint256[] memory words) = DEEP_FAMILY.ownedTokensPage(
        owner,
        page.startIndex,
        page.resultLength
      );
      _checkLength(words.length, page.resultLength);
      _checkLength(hashes.length, page.resultLength);
      items = new OwnedNFT[](words.length);
      ids = new uint256[](words.length);
      for (uint256 i; i < words.length; ++i) {
        OwnedNFT memory item = items[i];
        uint256 word = words[i];
        item.versionIndex = Codec.second(word);
        item.tokenId = Codec.first(word);
        item.personHash = hashes[i];
        ids[i] = item.tokenId;
      }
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
  ) external view returns (IDeepFamilyArchiveSummaries.StorySummary[] memory rows) {
    if (tokenIds.length == 1) {
      // Avoid encoding an entire batch twice for one NFT. Only minting or an
      // NFT holder can create a record, and tokens cannot be burned. An empty
      // state still needs an ownership check to distinguish a missing token.
      uint256 id = tokenIds[0];
      rows = new IDeepFamilyArchiveSummaries.StorySummary[](1);
      IDeepFamilyArchiveSummaries.StorySummary memory row = rows[0];
      row.state = ARCHIVE.storyState(id);
      if (row.state.totalRecords == 0) _requireOwned(id);
      else row.initial = ARCHIVE.storyRecordRef(id, 0);
      return rows;
    }
    _validateTokenIds(tokenIds, MAX_STORY_PAGE_SIZE);
    rows = ARCHIVE.storySummaries(tokenIds);
    _checkLength(rows.length, tokenIds.length);
  }

  function getStoryRecordRef(
    uint256 tokenId,
    uint64 index
  ) external view returns (IDeepFamilyArchive.StoryRecordRef memory record) {
    _requireOwned(tokenId);
    if (index >= ARCHIVE.storyState(tokenId).totalRecords) revert RecordIndexOutOfRange();
    return ARCHIVE.storyRecordRef(tokenId, index);
  }

  /// @notice Return both bindings for the client to check at the snapshot block.
  function getLineageSources() external view returns (address family, address index) {
    return (address(DEEP_FAMILY), DEEP_FAMILY.lineageIndex());
  }

  /// @notice Keep both versions so the client can reject inconsistent indexed metadata.
  function getLineageEndorsement(
    bytes32 personHash,
    address account
  ) external view returns (uint256 familyVersion, uint256 indexedVersion, uint64 writtenAt) {
    uint256 endorsedTokenId;
    (familyVersion, endorsedTokenId) = DEEP_FAMILY.endorsementOf(personHash, account);
    // Contributor endorsements have no token. A token always requires a version.
    if (endorsedTokenId != 0 && familyVersion == 0) revert InvalidBatchResult();
    (indexedVersion, writtenAt) = IDeepFamilyLineageIndex(DEEP_FAMILY.lineageIndex())
      .getEndorsementMetadata(personHash, account);
  }

  /// @notice Parent hashes in request order. Missing versions return an all-zero row.
  function getVersionLinks(
    Codec.VersionRef[] calldata refs
  ) external view returns (VersionLink[] memory links) {
    if (refs.length > MAX_QUERY_PAGE_SIZE) revert PageSizeExceedsLimit();
    return _versionLinks(refs);
  }

  /// @notice A single person's parent links and total, without NFT or submitter fields.
  function listVersionLinks(
    bytes32 personHash,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (VersionLink[] memory links, uint256 totalVersions, bool hasMore, uint256 nextOffset)
  {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    totalVersions = DEEP_FAMILY.personVersionsCount(personHash);
    PaginationResult memory page = _getPaginationParams(totalVersions, offset, limit);
    if (page.resultLength != 0) {
      Codec.VersionRef[] memory refs = new Codec.VersionRef[](page.resultLength);
      for (uint256 i; i < refs.length; ++i) {
        Codec.VersionRef memory ref = refs[i];
        ref.personHash = personHash;
        ref.versionIndex = page.startIndex + i + 1;
      }
      links = _versionLinks(refs);
    }
    return (links, totalVersions, page.hasMore, page.nextOffset);
  }

  function _versionLinks(
    Codec.VersionRef[] memory refs
  ) private view returns (VersionLink[] memory links) {
    (bytes32[] memory hashes, uint256 exists) = DEEP_FAMILY.parentLinkRecords(refs);
    _checkLength(hashes.length, refs.length * 2);
    if (exists >> refs.length != 0) revert InvalidBatchResult();
    links = new VersionLink[](refs.length);
    for (uint256 i; i < refs.length; ++i) {
      if (((exists >> i) & 1) != 0) {
        VersionLink memory link = links[i];
        Codec.VersionRef memory ref = refs[i];
        link.personHash = ref.personHash;
        link.versionIndex = ref.versionIndex;
        uint256 offset = i << 1;
        link.fatherHash = hashes[offset];
        link.motherHash = hashes[offset | 1];
      }
    }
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
      DeepFamilyRecords.ChildRef[] memory items,
      uint256 totalCount,
      bool hasMore,
      uint256 nextOffset
    )
  {
    if (parentHash == bytes32(0)) revert InvalidPersonHash();
    if (
      parentVersionIndex != 0 && parentVersionIndex > DEEP_FAMILY.personVersionsCount(parentHash)
    ) {
      revert InvalidVersionIndex();
    }

    totalCount = DEEP_FAMILY.childrenCount(parentHash, parentVersionIndex);
    PaginationResult memory page = _getPaginationParams(totalCount, offset, limit);

    if (page.resultLength != 0) {
      items = DEEP_FAMILY.childrenPage(
        parentHash,
        parentVersionIndex,
        page.startIndex,
        page.resultLength
      );
      _checkLength(items.length, page.resultLength);
    }
    return (items, totalCount, page.hasMore, page.nextOffset);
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

    if (page.resultLength != 0) {
      versions = DEEP_FAMILY.personVersionsPage(personHash, page.startIndex, page.resultLength);
      _checkLength(versions.length, page.resultLength);
    }
    return (versions, totalVersions, page.hasMore, page.nextOffset);
  }

  function listVersionEndorsements(
    bytes32 personHash,
    uint256 offset,
    uint256 limit,
    address viewer
  )
    external
    view
    returns (VersionStats[] memory items, uint256 totalVersions, bool hasMore, uint256 nextOffset)
  {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    totalVersions = DEEP_FAMILY.personVersionsCount(personHash);
    PaginationResult memory page = _getPaginationParams(totalVersions, offset, limit);
    // Deployment checks request an empty page to confirm that the family supports this call.
    uint256[] memory rows = DEEP_FAMILY.packedStatsPage(
      personHash,
      viewer,
      page.startIndex,
      page.resultLength
    );
    _checkLength(rows.length, page.resultLength);
    items = new VersionStats[](page.resultLength);
    for (uint256 i; i < rows.length; ++i) {
      VersionStats memory item = items[i];
      item.versionIndex = page.startIndex + i + 1;
      (item.endorsementCount, item.latestTokenId, item.tokenCount, item.pinnedTokenId) = Codec
        .unpack(rows[i]);
    }
    return (items, totalVersions, page.hasMore, page.nextOffset);
  }

  function listUserEndorsements(
    address user,
    uint256 offset,
    uint256 limit
  )
    external
    view
    returns (UserEndorsement[] memory items, uint256 totalCount, bool hasMore, uint256 nextOffset)
  {
    totalCount = DEEP_FAMILY.userEndorsedPersonsCount(user);
    PaginationResult memory page = _getPaginationParams(totalCount, offset, limit);
    if (page.resultLength != 0) {
      (bytes32[] memory hashes, uint256[] memory words) = DEEP_FAMILY.packedEndorsementsPage(
        user,
        page.startIndex,
        page.resultLength
      );
      _checkLength(hashes.length, page.resultLength);
      _checkLength(words.length, page.resultLength);
      items = new UserEndorsement[](page.resultLength);
      for (uint256 i; i < hashes.length; ++i) {
        UserEndorsement memory item = items[i];
        item.personHash = hashes[i];
        (item.versionIndex, item.endorsementCount, item.latestTokenId, item.endorsedTokenId) = Codec
          .unpack(words[i]);
      }
    }
    return (items, totalCount, page.hasMore, page.nextOffset);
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

    if (page.resultLength != 0) {
      accounts = DEEP_FAMILY.trustedEndorsersPage(
        personHash,
        versionIndex,
        page.startIndex,
        page.resultLength
      );
      _checkLength(accounts.length, page.resultLength);
    }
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
    if (page.resultLength != 0) {
      records = ARCHIVE.storyRecordsPage(tokenId, uint64(page.startIndex), page.resultLength);
      _checkLength(records.length, page.resultLength);
    }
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

  function _validateVersionRef(bytes32 personHash, uint256 versionIndex) private pure {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    if (versionIndex == 0) revert InvalidVersionIndex();
  }

  function _validateVersion(bytes32 personHash, uint256 versionIndex) internal view {
    _validateVersionRef(personHash, versionIndex);
    if (versionIndex > DEEP_FAMILY.personVersionsCount(personHash)) revert InvalidVersionIndex();
  }

  function _requireOwned(uint256 tokenId) internal view {
    if (DEEP_FAMILY.ownerOf(tokenId) == address(0)) {
      revert IERC721Errors.ERC721NonexistentToken(tokenId);
    }
  }
}
