// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IDeepFamilyArchive} from "./IDeepFamilyArchive.sol";

/// @dev Separate ERC-165 capability so the original Archive interface ID stays stable.
interface IDeepFamilyArchiveSummaries is IDeepFamilyArchive {
  struct StorySummary {
    StoryState state;
    StoryRecordRef initial;
  }

  /// @notice One state and optional record zero per input, preserving order and duplicates.
  function storySummaries(
    uint256[] calldata tokenIds
  ) external view returns (StorySummary[] memory rows);
}
