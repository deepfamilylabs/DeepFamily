// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IProofVerifierAdapter} from "../interfaces/IProofVerifierAdapter.sol";
import {ProofConstants} from "../libraries/ProofConstants.sol";
import {NFTTypes as T} from "./NFTTypes.sol";
import {NFTMetadataRenderer} from "./NFTMetadataRenderer.sol";
import {MintCalendar} from "../libraries/MintCalendar.sol";
import {ERC165Checker} from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";
import {FamilyBound} from "./FamilyBound.sol";
import {IDeepFamilyLineageIndex} from "../interfaces/IDeepFamilyLineageIndex.sol";
import {ArchiveData} from "./ArchiveData.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {IDeepFamilyArchiveSummaries} from "../interfaces/IDeepFamilyArchiveSummaries.sol";

/// @dev Linked library. Storage and address(this) belong to the NFT proxy.
library FamilyLogicLib {
  error InvalidDisclosure();
  error InvalidVerifierAddress();
  error InvalidArchive();
  error InvalidLineageIndex();
  error InvalidZKProof();
  error InvalidBirthCutoff();
  error InvalidNickname();
  error InvalidAvatar();
  error InvalidAvatarData();

  struct MintAuthorization {
    address adapter;
    uint8 encoding;
    uint256 identityCommitment;
    uint256 suiteCommitment;
    uint256 versionIndex;
    uint32 birthCutoff;
    bytes32 storyHash;
  }

  uint256 private constant DOMAIN_DISCLOSURE = 1003;
  uint256 private constant FIELD =
    21888242871839275222246405745257275088548364400416034343698204186575808495617;
  bytes32 private constant BIOGRAPHY_SCHEMA_ID =
    keccak256("deepfamily/story-biography-envelope@1.0");
  // DFSE v1, canonical JSON, gzip-v1, biography description flag.
  bytes8 private constant DESCRIPTION_HEADER = 0x4446534501010101;
  uint256 private constant DFSE_HEADER_BYTES = 48;
  uint256 private constant MAX_DESCRIPTION_BYTES = 512;
  uint256 private constant MAX_AVATAR_BYTES = 16_384;

  function requireVerifierPurpose(address adapter, uint8 purpose) external view {
    try IProofVerifierAdapter(adapter).supportsPurpose(purpose) returns (bool supported) {
      if (!supported) revert InvalidVerifierAddress();
    } catch {
      revert InvalidVerifierAddress();
    }
  }

  function _isBoundModule(address candidate, bytes4 interfaceId) private view returns (bool) {
    if (candidate.code.length == 0 || !ERC165Checker.supportsInterface(candidate, interfaceId))
      return false;
    try FamilyBound(candidate).DEEP_FAMILY() returns (address bound) {
      return bound == address(this);
    } catch {
      return false;
    }
  }

  function validateArchive(address candidate) external view {
    if (!_isBoundModule(candidate, type(IDeepFamilyArchive).interfaceId)) revert InvalidArchive();
    // This binding is permanent. Reject an older Archive before setting it.
    if (
      !ERC165Checker.supportsERC165InterfaceUnchecked(
        candidate,
        type(IDeepFamilyArchiveSummaries).interfaceId
      )
    ) revert InvalidArchive();
    IDeepFamilyArchive target = IDeepFamilyArchive(candidate);
    try target.archiveKind() returns (bytes32 kind) {
      if (kind != keccak256("deepfamily.archive.v1")) revert InvalidArchive();
    } catch {
      revert InvalidArchive();
    }
  }

  function validateIndex(address candidate) external view {
    if (!_isBoundModule(candidate, type(IDeepFamilyLineageIndex).interfaceId))
      revert InvalidLineageIndex();
    IDeepFamilyLineageIndex target = IDeepFamilyLineageIndex(candidate);
    try target.indexKind() returns (bytes32 kind) {
      if (kind != keccak256("deepfamily.lineage-index.v1")) revert InvalidLineageIndex();
    } catch {
      revert InvalidLineageIndex();
    }
  }

  /// @dev One fixed library call for all IDs. The compact branch never touches the
  /// supplement, image contents or archive. No state is kept by the library.
  function readProfiles(
    mapping(uint256 => T.NFTProfile) storage profiles,
    uint256[] calldata ids,
    bool compact
  ) external view returns (bytes memory) {
    if (compact) {
      T.Presentation[] memory items = new T.Presentation[](ids.length);
      for (uint256 i; i < ids.length; ++i) {
        T.NFTProfile storage profile = profiles[ids[i]];
        if (profile.disclosureMask & T.DISCLOSE_FULL_NAME != 0)
          items[i].fullName = profile.identity.fullName;
        items[i].nickname = profile.nickname;
        items[i].hasAvatar = profile.avatar.payloadLength != 0;
      }
      return abi.encode(items);
    }
    T.NFTProfile[] memory rows = new T.NFTProfile[](ids.length);
    for (uint256 i; i < ids.length; ++i) rows[i] = profiles[ids[i]];
    return abi.encode(rows);
  }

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
    jpeg = ArchiveData.read(avatar.pointer, 0, size);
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
      if (bytes5(ArchiveData.read(segment, 0, 5)) != 0x4446425001) return "";
      segment = address(bytes20(ArchiveData.read(segment, 85, 20)));
    }
    if (bytes8(ArchiveData.read(segment, 0, 8)) != DESCRIPTION_HEADER) return "";
    uint256 length = uint16(bytes2(ArchiveData.read(segment, DFSE_HEADER_BYTES, 2)));
    uint256 start = DFSE_HEADER_BYTES + 2;
    if (
      length == 0 ||
      length > MAX_DESCRIPTION_BYTES ||
      record.blob.payloadLength < start + length + 20 ||
      bytes4(ArchiveData.read(segment, start + length, 4)) != 0x1f8b0800
    ) return "";
    string memory excerpt = string(ArchiveData.read(segment, start, length));
    return NFTMetadataRenderer.validateText(excerpt) ? excerpt : "";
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
      n < 16 || n > MAX_AVATAR_BYTES || bytes2(data[:2]) != 0xffd8 || bytes2(data[n - 2:]) != 0xffd9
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
  function _prepareDisclosure(
    T.MintProfile calldata p,
    bytes calldata avatar,
    uint256 versionIndex,
    uint32 birthCutoff,
    bytes32 storyHash
  ) private view returns (T.Disclosure memory disclosure, bytes32 avatarHash) {
    _validate(p);
    // A proof may cross UTC midnight. Older cutoffs only make the comparison stricter.
    if (!MintCalendar.allowsCutoff(block.timestamp, birthCutoff)) revert InvalidBirthCutoff();
    if (avatar.length != 0) _checkAvatar(avatar);
    avatarHash = keccak256(avatar);

    T.DisclosedIdentity calldata i = p.identity;
    disclosure.packedDisclosureParams =
      DOMAIN_DISCLOSURE +
      (p.disclosureMask << 16) +
      (uint256(birthCutoff) << 26);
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

  function _verifyMintProof(
    MintAuthorization calldata auth,
    T.Disclosure memory disclosure,
    bytes calldata proofData
  ) private view {
    uint256[] memory ps = new uint256[](ProofConstants.MINT_DISCLOSURE_PUBLIC_SIGNALS_LEN);
    // Match MintDisclosure's public output order. Derive the caller from this transaction.
    ps[0] = auth.identityCommitment;
    ps[1] = disclosure.packedDisclosureParams;
    ps[2] = disclosure.disclosedNameField;
    ps[3] = disclosure.packedDisclosedBirthGender;
    ps[4] = disclosure.mintContextField;
    ps[5] = uint256(uint160(msg.sender));
    ps[6] = auth.suiteCommitment;

    if (
      !IProofVerifierAdapter(auth.adapter).verifyProof(
        ProofConstants.PROOF_PURPOSE_MINT_DISCLOSURE,
        auth.encoding,
        proofData,
        ps
      )
    ) {
      revert InvalidZKProof();
    }
  }

  function verifyAndStore(
    T.NFTProfile storage target,
    T.MintProfile calldata p,
    bytes calldata avatar,
    MintAuthorization calldata auth,
    bytes calldata proofData
  ) external {
    (T.Disclosure memory disclosure, bytes32 avatarHash) = _prepareDisclosure(
      p,
      avatar,
      auth.versionIndex,
      auth.birthCutoff,
      auth.storyHash
    );
    _verifyMintProof(auth, disclosure, proofData);
    if (avatar.length != 0) {
      target.avatar = IDeepFamilyArchive.BlobRef(
        avatarHash,
        ArchiveData.write(avatar),
        uint64(avatar.length),
        1
      );
    }
    target.nickname = p.nickname;
    target.disclosureMask = p.disclosureMask;
    target.identity = p.identity;
    target.supplement = p.supplement;
  }
}
