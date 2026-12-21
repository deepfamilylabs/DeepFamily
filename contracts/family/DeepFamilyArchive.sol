// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QueryPage} from "../libraries/QueryPage.sol";
import {FamilyBound} from "./FamilyBound.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {IDeepFamilyArchiveSummaries} from "../interfaces/IDeepFamilyArchiveSummaries.sol";
import {ERC165} from "@openzeppelin/contracts/utils/introspection/ERC165.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {BlobArchive} from "./BlobArchive.sol";

interface IArchiveDeepFamily {
  function archive() external view returns (address);
  function ownerOf(uint256 tokenId) external view returns (address);
}

contract DeepFamilyArchive is FamilyBound, IDeepFamilyArchiveSummaries, ERC165, BlobArchive {
  error UnauthorizedCaller();
  error ArchiveNotActive();
  error MustBeNFTHolder();
  error InvalidSchemaId();
  error InvalidStoryPage();
  error PayloadHashMismatch();
  error StoryIndexMismatch();
  error StoryHeadMismatch();
  error StoryAlreadySealed();
  error StoryNotFound();
  error StoryAlreadyInitialized();
  error InvalidStoryAuthor();

  bytes32 public constant STORY_RECORD_DOMAIN = keccak256("deepfamily.archive.story-record.v1");
  bytes32 public constant STORY_HEAD_DOMAIN = keccak256("deepfamily.archive.story-head.v1");
  bytes32 public constant BIOGRAPHY_SCHEMA_ID =
    keccak256("deepfamily/story-biography-envelope@1.0");

  mapping(uint256 tokenId => mapping(uint64 index => StoryRecordRef record)) private _storyRecords;
  mapping(uint256 tokenId => StoryState state) private _storyStates;
  mapping(uint256 tokenId => bool initialized) private _emptyStoryInitialized;

  constructor(address deepFamily) FamilyBound(deepFamily) {}

  function archiveKind() external pure override returns (bytes32) {
    return keccak256("deepfamily.archive.v1");
  }

  function supportsInterface(
    bytes4 interfaceId
  ) public view override(ERC165, IERC165) returns (bool) {
    return
      interfaceId == type(IDeepFamilyArchive).interfaceId ||
      interfaceId == type(IDeepFamilyArchiveSummaries).interfaceId ||
      super.supportsInterface(interfaceId);
  }

  /** @notice Seed a mint's immutable biography before its ERC721 receiver callback. */
  function initializeStory(
    uint256 tokenId,
    address author,
    bytes calldata payload,
    bytes32 expectedPayloadHash
  ) external override {
    if (msg.sender != DEEP_FAMILY) revert UnauthorizedCaller();
    _requireActive();
    if (_emptyStoryInitialized[tokenId] || _storyStates[tokenId].totalRecords != 0)
      revert StoryAlreadyInitialized();
    if (author == address(0)) revert InvalidStoryAuthor();
    bytes32 payloadHash = keccak256(payload);
    if (payloadHash != expectedPayloadHash) revert PayloadHashMismatch();
    if (payload.length == 0) {
      _emptyStoryInitialized[tokenId] = true;
    } else {
      _appendRecord(tokenId, BIOGRAPHY_SCHEMA_ID, payload, payloadHash, author);
    }
  }

  function appendStoryRecord(
    uint256 tokenId,
    uint64 expectedIndex,
    bytes32 expectedHead,
    bytes32 schemaId,
    bytes calldata payload,
    bytes32 expectedPayloadHash
  ) external override returns (StoryRecordRef memory record) {
    _requireActive();
    _requireNFTHolder(tokenId);
    StoryState storage state = _storyStates[tokenId];
    if (state.isSealed) revert StoryAlreadySealed();
    if (expectedIndex != state.totalRecords) revert StoryIndexMismatch();
    if (expectedHead != state.recordsHead) revert StoryHeadMismatch();
    if (schemaId == bytes32(0) || schemaId == BIOGRAPHY_SCHEMA_ID) revert InvalidSchemaId();
    bytes32 payloadHash = keccak256(payload);
    if (payloadHash != expectedPayloadHash) revert PayloadHashMismatch();
    return _appendRecord(tokenId, schemaId, payload, payloadHash, msg.sender);
  }

  function _appendRecord(
    uint256 tokenId,
    bytes32 schemaId,
    bytes calldata payload,
    bytes32 payloadHash,
    address author
  ) internal returns (StoryRecordRef memory record) {
    StoryState storage state = _storyStates[tokenId];
    uint64 index = state.totalRecords;
    record = StoryRecordRef({
      blob: _storeBlob(payload, payloadHash),
      schemaId: schemaId,
      author: author,
      timestamp: uint64(block.timestamp)
    });
    bytes32 recordHash = _recordHash(block.chainid, address(this), tokenId, index, record);
    bytes32 newHead = _nextHead(state.recordsHead, recordHash);
    _storyRecords[tokenId][index] = record;
    state.recordsHead = newHead;
    state.totalRecords += 1;
    state.totalPayloadLength += record.blob.payloadLength;
    state.lastUpdateTime = record.timestamp;
    emit StoryRecordAppended(
      tokenId,
      index,
      record.blob,
      schemaId,
      record.author,
      record.timestamp,
      recordHash,
      newHead
    );
  }

  function sealStory(
    uint256 tokenId,
    uint64 expectedCount,
    bytes32 expectedHead
  ) external override returns (StoryState memory state) {
    _requireActive();
    _requireNFTHolder(tokenId);
    StoryState storage stored = _storyStates[tokenId];
    if (stored.isSealed) revert StoryAlreadySealed();
    if (expectedCount != stored.totalRecords) revert StoryIndexMismatch();
    if (expectedHead != stored.recordsHead) revert StoryHeadMismatch();
    if (stored.totalRecords == 0) revert StoryNotFound();
    stored.isSealed = true;
    stored.lastUpdateTime = uint64(block.timestamp);
    state = stored;
    emit StorySealed(
      tokenId,
      state.totalRecords,
      state.recordsHead,
      state.totalPayloadLength,
      msg.sender,
      state.lastUpdateTime
    );
  }

  function storyRecordRef(
    uint256 tokenId,
    uint64 index
  ) external view override returns (StoryRecordRef memory record) {
    return _storyRecords[tokenId][index];
  }

  function storyRecordsPage(
    uint256 tokenId,
    uint64 start,
    uint256 count
  ) external view override returns (StoryRecordRef[] memory records) {
    if (!QueryPage.fits(_storyStates[tokenId].totalRecords, start, count, QueryPage.STORIES))
      revert InvalidStoryPage();
    records = new StoryRecordRef[](count);
    for (uint256 i; i < count; ++i) records[i] = _storyRecords[tokenId][start + uint64(i)];
  }

  function storyState(uint256 tokenId) external view override returns (StoryState memory state) {
    return _storyStates[tokenId];
  }

  /// @dev The Reader validates NFT existence. Empty archives have an all-zero initial ref.
  function storySummaries(
    uint256[] calldata tokenIds
  ) external view override returns (StorySummary[] memory rows) {
    if (tokenIds.length > QueryPage.STORIES) revert InvalidStoryPage();
    rows = new StorySummary[](tokenIds.length);
    for (uint256 i; i < tokenIds.length; ++i) {
      uint256 id = tokenIds[i];
      StoryState storage state = _storyStates[id];
      // Empty archives cannot be sealed. Their entire summary is already zero.
      if (state.totalRecords != 0) {
        StorySummary memory row = rows[i];
        // Fill the preallocated state in place, reusing the packed count slot.
        StoryState memory summary = row.state;
        summary.recordsHead = state.recordsHead;
        summary.totalRecords = state.totalRecords;
        summary.totalPayloadLength = state.totalPayloadLength;
        summary.lastUpdateTime = state.lastUpdateTime;
        summary.isSealed = state.isSealed;
        row.initial = _storyRecords[id][0];
      }
    }
  }

  function _recordHash(
    uint256 chainId,
    address archiveAddress,
    uint256 tokenId,
    uint64 index,
    StoryRecordRef memory record
  ) internal pure returns (bytes32) {
    return
      keccak256(
        abi.encode(
          STORY_RECORD_DOMAIN,
          chainId,
          archiveAddress,
          tokenId,
          index,
          record.schemaId,
          record.blob.payloadHash,
          record.blob.payloadLength,
          record.author,
          record.timestamp
        )
      );
  }

  function _nextHead(bytes32 previousHead, bytes32 recordHash) internal pure returns (bytes32) {
    return keccak256(abi.encode(STORY_HEAD_DOMAIN, previousHead, recordHash));
  }

  function _requireActive() private view {
    try IArchiveDeepFamily(DEEP_FAMILY).archive() returns (address configured) {
      if (configured != address(this)) revert ArchiveNotActive();
    } catch {
      revert ArchiveNotActive();
    }
  }

  function _requireNFTHolder(uint256 tokenId) private view {
    try IArchiveDeepFamily(DEEP_FAMILY).ownerOf(tokenId) returns (address owner) {
      if (owner != msg.sender) revert MustBeNFTHolder();
    } catch {
      revert MustBeNFTHolder();
    }
  }
}
