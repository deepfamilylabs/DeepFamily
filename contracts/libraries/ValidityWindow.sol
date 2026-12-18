// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev Timestamps are integral seconds. Deadlines are exclusive. A proof may
/// refer to the exact instant a checkpoint was created or retired.
library ValidityWindow {
  function expired(uint256 nowTime, uint256 deadline) internal pure returns (bool) {
    return nowTime >= deadline;
  }

  function fresh(uint256 nowTime, uint256 asOf, uint256 lifetime) internal pure returns (bool) {
    return asOf <= nowTime && nowTime - asOf < lifetime;
  }

  function contains(uint256 start, uint256 end, uint256 asOf) internal pure returns (bool) {
    return start <= asOf && asOf <= end;
  }

  /// @dev Authorization roots store zero until their first retirement. A root
  /// that appears again still ends at the original retirement time.
  function rootValidThrough(
    uint256 nowTime,
    uint256 firstRetiredAt
  ) internal pure returns (uint256) {
    return firstRetiredAt == 0 ? nowTime : firstRetiredAt;
  }
}
