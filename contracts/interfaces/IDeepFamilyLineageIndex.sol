// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

interface IDeepFamilyLineageIndex is IERC165 {
  struct Checkpoint {
    uint256 endorsementRoot;
    uint256 trustedRoot;
    uint256 createdAt;
    uint256 retiredAt;
  }

  struct VersionSnapshot {
    bytes32 personHash;
    uint256 versionIndex;
    uint256 identityCommitment;
    uint256 fatherIdentityCommitment;
    uint256 motherIdentityCommitment;
    uint32 identitySuiteId;
  }

  struct EndorsementSnapshot {
    bytes32 personHash;
    address endorser;
    uint256 versionIndex;
    uint64 writtenAt;
    bool active;
  }

  struct TrustedSnapshot {
    bytes32 personHash;
    uint256 versionIndex;
    address account;
    bool active;
  }

  event LeafWritten(uint8 indexed treeId, uint256 indexed leafIndex, uint256 leaf, uint256 root);
  event CheckpointCreated(
    uint256 indexed checkpointId,
    uint256 endorsementRoot,
    uint256 trustedRoot,
    uint256 createdAt
  );
  /// @dev Claims need both parent commitments to open the parents digest.
  event VersionIndexed(
    bytes32 indexed personHash,
    uint256 indexed versionIndex,
    uint256 identityCommitment,
    uint256 fatherIdentityCommitment,
    uint256 motherIdentityCommitment,
    uint32 identitySuiteId
  );

  function DEEP_FAMILY() external view returns (address);
  function indexKind() external pure returns (bytes32);

  function onVersionAdded(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 identityCommitment,
    uint256 fatherIdentityCommitment,
    uint256 motherIdentityCommitment,
    uint32 identitySuiteId
  ) external;
  function onTrustedEndorserSet(
    bytes32 personHash,
    uint256 versionIndex,
    address account,
    bool trusted
  ) external;
  function onEndorsementSet(bytes32 personHash, address endorser, uint256 versionIndex) external;
  function onEndorsementCleared(bytes32 personHash, address endorser) external;

  function root(uint8 treeId) external view returns (uint256);
  function size(uint8 treeId) external view returns (uint256);
  function depth(uint8 treeId) external view returns (uint256);
  /// @notice Read all pages and roots at one block. Offsets start at zero and limits range
  /// from 1 to 256. An offset equal to the count returns an empty page.
  function getLeafPage(
    uint8 treeId,
    uint256 start,
    uint256 limit
  ) external view returns (uint256[] memory);
  function versionMetadataCount() external view returns (uint256);
  function getVersionPage(
    uint256 start,
    uint256 limit
  ) external view returns (VersionSnapshot[] memory);
  /// @notice Cancelled endorsements keep their slots.
  function getEndorsementPage(
    uint256 start,
    uint256 limit
  ) external view returns (EndorsementSnapshot[] memory);
  /// @notice Removed accounts keep their slots.
  function getTrustedPage(
    uint256 start,
    uint256 limit
  ) external view returns (TrustedSnapshot[] memory);
  function CHECKPOINT_RETIREMENT_WINDOW() external view returns (uint256);
  function currentCheckpointId() external view returns (uint256);
  function getCheckpoint(
    uint256 checkpointId
  )
    external
    view
    returns (uint256 endorsementRoot, uint256 trustedRoot, uint256 createdAt, uint256 retiredAt);
  /// @dev A retired checkpoint requires asOf <= retiredAt and expires strictly at its deadline.
  function isKnownCheckpoint(
    uint256 checkpointId,
    uint256 endorsementRoot,
    uint256 trustedRoot,
    uint256 asOf
  ) external view returns (bool);
  function identityCommitmentOf(bytes32 personHash) external view returns (uint256);
  function parentsDigestOf(
    bytes32 personHash,
    uint256 versionIndex
  ) external view returns (uint256);
  /** @notice Exact version parent openings, including parents not independently registered. */
  function versionParents(
    bytes32 personHash,
    uint256 versionIndex
  )
    external
    view
    returns (
      uint256 fatherIdentityCommitment,
      uint256 motherIdentityCommitment,
      uint32 identitySuiteId
    );
  function endorsementLeafIndex(
    bytes32 personHash,
    address endorser
  ) external view returns (bool exists, uint256 leafIndex);
  /// @notice Cancellation clears both the version and timestamp.
  function getEndorsementMetadata(
    bytes32 personHash,
    address endorser
  ) external view returns (uint256 versionIndex, uint64 writtenAt);
  function trustedLeafIndex(
    bytes32 personHash,
    uint256 versionIndex,
    address account
  ) external view returns (bool exists, uint256 leafIndex);

  /// @dev proofIndex packs directions only for present siblings.
  function getMerkleProof(
    uint8 treeId,
    uint256 leafIndex
  )
    external
    view
    returns (
      uint256 leaf,
      uint256 proofRoot,
      uint256 proofIndex,
      uint256 proofDepth,
      uint256[] memory siblings
    );
}
