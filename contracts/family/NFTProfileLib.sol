// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {NFTTypes as T} from "./NFTTypes.sol";
import {NFTMetadataRenderer} from "./NFTMetadataRenderer.sol";
import {ArchiveData} from "./ArchiveData.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";

/// @dev Linked library. Storage and address(this) belong to the NFT proxy.
library NFTProfileLib {
  error InvalidDisclosure();
  error InvalidBirthCutoff();
  error InvalidNickname();
  error InvalidAvatar();
  error InvalidAvatarData();

  uint256 private constant DOMAIN_DISCLOSURE = 1003;
  uint256 private constant FIELD =
    21888242871839275222246405745257275088548364400416034343698204186575808495617;
  uint256 private constant SECONDS_PER_DAY = 86400;
  int256 private constant OFFSET19700101 = 2440588;
  bytes32 private constant BIOGRAPHY_SCHEMA_ID =
    keccak256("deepfamily/story-biography-envelope@1.0");
  // DFSE v1, canonical JSON, gzip-v1, biography description flag.
  bytes8 private constant DESCRIPTION_HEADER = 0x4446534501010101;
  uint256 private constant DFSE_HEADER_BYTES = 48;
  uint256 private constant MAX_DESCRIPTION_BYTES = 512;
  uint256 private constant MAX_AVATAR_BYTES = 16_384;

  function render(
    uint256 tokenId,
    T.NFTProfile storage profile,
    IDeepFamilyArchive archive
  ) external view returns (string memory) {
    T.NFTProfile memory snapshot = profile;
    return
      NFTMetadataRenderer.tokenURI(
        tokenId,
        snapshot,
        _readAvatar(snapshot.avatar),
        _description(archive, tokenId)
      );
  }

  // A portrait occupies one ArchiveData contract with a leading STOP byte.
  function _readAvatar(
    IDeepFamilyArchive.BlobRef memory avatar
  ) private view returns (bytes memory jpeg) {
    uint256 size = avatar.payloadLength;
    if (size == 0) return "";
    if (
      avatar.segmentCount != 1 || size > MAX_AVATAR_BYTES || avatar.pointer.code.length != size + 1
    ) revert InvalidAvatarData();
    jpeg = _readData(avatar.pointer, 0, size);
    if (keccak256(jpeg) != avatar.payloadHash) revert InvalidAvatarData();
  }

  // Only the immutable mint biography can supply an excerpt. The mint proof
  // binds the entire payload, including the excerpt. The shared codec checks
  // it against the decompressed text. Old envelopes have no description flag.
  function _description(
    IDeepFamilyArchive archive,
    uint256 tokenId
  ) private view returns (string memory) {
    IDeepFamilyArchive.StoryRecordRef memory record = archive.storyRecordRef(tokenId, 0);
    if (record.schemaId != BIOGRAPHY_SCHEMA_ID || record.blob.segmentCount == 0) return "";
    address segment = record.blob.pointer;
    if (record.blob.segmentCount > 1) {
      // DFBP v1 starts the packed segment addresses at payload offset 85.
      // The entire excerpt always fits in the first 16 KiB segment.
      if (bytes5(_readData(segment, 0, 5)) != 0x4446425001) return "";
      segment = address(bytes20(_readData(segment, 85, 20)));
    }
    if (bytes8(_readData(segment, 0, 8)) != DESCRIPTION_HEADER) return "";
    uint256 length = uint16(bytes2(_readData(segment, DFSE_HEADER_BYTES, 2)));
    uint256 start = DFSE_HEADER_BYTES + 2;
    if (
      length == 0 ||
      length > MAX_DESCRIPTION_BYTES ||
      record.blob.payloadLength < start + length + 20 ||
      bytes4(_readData(segment, start + length, 4)) != 0x1f8b0800
    ) return "";
    string memory excerpt = string(_readData(segment, start, length));
    return NFTMetadataRenderer.validateText(excerpt) ? excerpt : "";
  }

  // Read a bounded slice of immutable ArchiveData, skipping its leading STOP.
  function _readData(
    address pointer,
    uint256 offset,
    uint256 length
  ) private view returns (bytes memory data) {
    data = new bytes(length);
    assembly ("memory-safe") {
      extcodecopy(pointer, add(data, 32), add(offset, 1), length)
    }
  }

  // Zero denotes an unknown or undisclosed component. A private birth date is
  // checked in the proof as well, even if its year is omitted from the profile.
  function _validDate(uint16 year, uint8 month, uint8 day, bool bc) private pure returns (bool) {
    if (month > 12 || day > 31) return false;
    if (month == 2) {
      if (day != 29) return day < 29;
      if (year == 0) return true;
      // Gregorian leap rules use astronomical years (1 BCE is year zero).
      uint256 magnitude = bc ? year - 1 : year;
      return magnitude % 4 == 0 && (magnitude % 100 != 0 || magnitude % 400 == 0);
    }
    return day < 31 || (month != 4 && month != 6 && month != 9 && month != 11);
  }

  function _validate(T.MintProfile calldata p) private pure {
    T.DisclosedIdentity calldata i = p.identity;
    T.NFTSupplement calldata s = p.supplement;
    uint256 mask = p.disclosureMask;
    if (bytes(p.nickname).length > 128 || !NFTMetadataRenderer.validateText(p.nickname))
      revert InvalidNickname();
    if (
      mask > T.ALL_FIELDS ||
      (mask & T.DISCLOSE_FULL_NAME != 0) != (bytes(i.fullName).length > 0) ||
      bytes(i.fullName).length > 256 ||
      !NFTMetadataRenderer.validateText(i.fullName) ||
      (mask & T.DISCLOSE_GENDER == 0 && i.gender != 0) ||
      (mask & T.DISCLOSE_BIRTH_YEAR == 0 && (i.isBirthBC || i.birthYear != 0)) ||
      !_validDate(i.birthYear, i.birthMonth, i.birthDay, i.isBirthBC) ||
      (mask & T.DISCLOSE_BIRTH_MONTH == 0 && i.birthMonth != 0) ||
      (mask & T.DISCLOSE_BIRTH_DAY == 0 && i.birthDay != 0)
    ) revert InvalidDisclosure();
    if (
      bytes(s.birthPlace).length > 256 ||
      !NFTMetadataRenderer.validateText(s.birthPlace) ||
      (mask & T.DISCLOSE_BIRTH_PLACE == 0 && bytes(s.birthPlace).length != 0) ||
      (mask & T.DISCLOSE_DEATH_YEAR == 0 && (s.isDeathBC || s.deathYear != 0)) ||
      !_validDate(s.deathYear, s.deathMonth, s.deathDay, s.isDeathBC) ||
      (mask & T.DISCLOSE_DEATH_MONTH == 0 && s.deathMonth != 0) ||
      (mask & T.DISCLOSE_DEATH_DAY == 0 && s.deathDay != 0) ||
      bytes(s.deathPlace).length > 256 ||
      !NFTMetadataRenderer.validateText(s.deathPlace) ||
      (mask & T.DISCLOSE_DEATH_PLACE == 0 && bytes(s.deathPlace).length != 0)
    ) revert InvalidDisclosure();
  }

  // Limit avatar to one ArchiveData segment. Only the JPEG data URI is ever rendered.
  // Check marker lengths, SOF dimensions and exclude EXIF, comments and external profiles.
  function _checkAvatar(bytes calldata data) private pure {
    uint256 n = data.length;
    if (
      n < 16 ||
      n > MAX_AVATAR_BYTES ||
      bytes2(data[:2]) != 0xffd8 ||
      bytes2(data[n - 2:]) != 0xffd9
    ) revert InvalidAvatar();
    uint256 pos = 2;
    bool frame;
    while (pos + 4 < n) {
      if (data[pos] != 0xff) revert InvalidAvatar();
      uint8 marker = uint8(data[pos + 1]);
      pos += 2;
      uint256 length = uint16(bytes2(data[pos:pos + 2]));
      if (length < 2 || pos + length > n - 2) revert InvalidAvatar();
      if (marker == 0xc0 || marker == 0xc2) {
        if (frame || length < 11 || bytes4(data[pos + 3:pos + 7]) != 0x01000100)
          revert InvalidAvatar();
        frame = true;
      } else if (marker == 0xda) {
        if (!frame || length < 8 || pos + length >= n - 2) revert InvalidAvatar();
        return;
      } else if (marker != 0xe0 && marker != 0xdb && marker != 0xc4 && marker != 0xdd) {
        revert InvalidAvatar();
      }
      pos += length;
    }
    revert InvalidAvatar();
  }

  /// @dev Compute the verifier inputs before any profile writes or blob creation.
  function prepareDisclosure(
    T.MintProfile calldata p,
    bytes calldata avatar,
    uint256 versionIndex,
    uint32 birthCutoff,
    bytes32 storyHash
  ) external view returns (T.Disclosure memory disclosure, bytes32 avatarHash) {
    _validate(p);
    (uint256 year, uint256 month, uint256 day) = _timestampToDate(block.timestamp);
    // A proof may cross UTC midnight. Older cutoffs only make the comparison stricter.
    if (birthCutoff > (year - 18) * 10000 + month * 100 + day) revert InvalidBirthCutoff();
    if (avatar.length != 0) _checkAvatar(avatar);
    avatarHash = keccak256(avatar);

    T.DisclosedIdentity calldata i = p.identity;
    disclosure.packedDisclosureParams = DOMAIN_DISCLOSURE + (p.disclosureMask << 16) + (uint256(birthCutoff) << 26);
    if (p.disclosureMask & T.DISCLOSE_FULL_NAME != 0)
      disclosure.disclosedNameField =
        uint256(keccak256(abi.encodePacked("deepfamily:name-prehash:v1", bytes(i.fullName)))) %
        FIELD;
    disclosure.packedDisclosedBirthGender =
      (uint256(i.birthYear) << 25) |
      (uint256(i.birthMonth) << 17) |
      (uint256(i.birthDay) << 9) |
      (uint256(i.gender) << 1) |
      (i.isBirthBC ? 1 : 0);
    disclosure.mintContextField =
      uint256(
        keccak256(
          abi.encode(
            block.chainid,
            address(this),
            versionIndex,
            keccak256(abi.encode(p)),
            avatarHash,
            storyHash
          )
        )
      ) %
      FIELD;
  }

  function store(
    T.NFTProfile storage target,
    T.MintProfile calldata p,
    bytes calldata avatar,
    bytes32 avatarHash
  ) external {
    if (avatar.length != 0) {
      target.avatar = IDeepFamilyArchive.BlobRef(
        avatarHash,
        address(new ArchiveData(avatar)),
        uint64(avatar.length),
        1
      );
    }
    target.nickname = p.nickname;
    target.disclosureMask = p.disclosureMask;
    target.identity = p.identity;
    target.supplement = p.supplement;
  }

  function _timestampToDate(
    uint256 timestamp
  ) private pure returns (uint256 year, uint256 month, uint256 day) {
    uint256 daysSinceEpoch = timestamp / SECONDS_PER_DAY;
    int256 dayCount = int256(daysSinceEpoch);

    int256 dateOffset = dayCount + 68569 + OFFSET19700101;
    int256 n = (4 * dateOffset) / 146097;
    dateOffset = dateOffset - (146097 * n + 3) / 4;
    int256 yearValue = (4000 * (dateOffset + 1)) / 1461001;
    dateOffset = dateOffset - (1461 * yearValue) / 4 + 31;
    int256 monthValue = (80 * dateOffset) / 2447;
    int256 dayValue = dateOffset - (2447 * monthValue) / 80;
    dateOffset = monthValue / 11;
    monthValue = monthValue + 2 - 12 * dateOffset;
    yearValue = 100 * (n - 49) + yearValue + dateOffset;

    return (uint256(yearValue), uint256(monthValue), uint256(dayValue));
  }
}
