// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {ERC165} from "@openzeppelin/contracts/utils/introspection/ERC165.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {INFTArtworkRenderer} from "../interfaces/INFTArtworkRenderer.sol";

/// @dev Stateless renderer shared by all tokens using this design.
contract NFTArtworkRenderer is INFTArtworkRenderer, ERC165 {
  error InvalidAvatarData();

  function supportsInterface(
    bytes4 interfaceId
  ) public view override(ERC165, IERC165) returns (bool) {
    return
      interfaceId == type(INFTArtworkRenderer).interfaceId || super.supportsInterface(interfaceId);
  }

  function image(
    uint256,
    IDeepFamilyArchive.BlobRef calldata avatar
  ) external view override returns (bytes memory) {
    if (avatar.payloadLength == 0) return "";
    address pointer = avatar.pointer;
    uint256 size = avatar.payloadLength;
    if (avatar.segmentCount != 1 || size > 16384 || pointer.code.length != size + 1)
      revert InvalidAvatarData();
    bytes memory jpeg = new bytes(size);
    // ArchiveData writes a leading STOP byte before the exact submitted payload.
    assembly ("memory-safe") {
      extcodecopy(pointer, add(jpeg, 32), 1, size)
    }
    if (keccak256(jpeg) != avatar.payloadHash) revert InvalidAvatarData();
    return
      abi.encodePacked(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 288 288'>",
        "<image width='288' height='288' href='data:image/jpeg;base64,",
        Base64.encode(jpeg),
        "'/></svg>"
      );
  }
}
