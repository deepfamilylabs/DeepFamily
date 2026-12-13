// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IDeepFamilyArchive} from "./IDeepFamilyArchive.sol";

interface INFTArtworkRenderer is IERC165 {
  /// @return Raw SVG bytes. The caller owns the data URI and JSON encoding.
  function image(
    uint256 tokenId,
    IDeepFamilyArchive.BlobRef calldata avatar
  ) external view returns (bytes memory);
}
