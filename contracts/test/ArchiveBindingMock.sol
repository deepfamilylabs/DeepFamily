// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {IDeepFamilyArchiveSummaries} from "../interfaces/IDeepFamilyArchiveSummaries.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

contract ArchiveBindingMock {
  address public immutable DEEP_FAMILY;
  bytes32 private immutable ARCHIVE_KIND;
  uint8 private immutable CAPABILITY;

  constructor(address bound, bytes32 kind, uint8 interfaces) {
    DEEP_FAMILY = bound;
    ARCHIVE_KIND = kind;
    CAPABILITY = interfaces;
  }

  function archiveKind() external view returns (bytes32) {
    return ARCHIVE_KIND;
  }

  function supportsInterface(bytes4 id) external view returns (bool) {
    if (CAPABILITY == 2) return true;
    if (id == type(IDeepFamilyArchiveSummaries).interfaceId) return CAPABILITY == 1;
    return
      (CAPABILITY == 1 || CAPABILITY == 3) &&
      (id == type(IERC165).interfaceId || id == type(IDeepFamilyArchive).interfaceId);
  }
}
