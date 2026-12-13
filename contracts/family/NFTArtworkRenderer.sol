// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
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
    uint256 tokenId,
    IDeepFamilyArchive.BlobRef calldata avatar
  ) external view override returns (bytes memory) {
    string memory portrait = avatar.payloadLength == 0 ? _generated(tokenId) : _uploaded(avatar);
    return
      abi.encodePacked(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 288 288'>",
        portrait,
        "</svg>"
      );
  }

  function _uploaded(
    IDeepFamilyArchive.BlobRef calldata avatar
  ) private view returns (string memory) {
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
      string.concat(
        "<image width='288' height='288' href='data:image/jpeg;base64,",
        Base64.encode(jpeg),
        "'/>"
      );
  }

  function _generated(uint256 tokenId) private pure returns (string memory) {
    uint256 seed = uint256(keccak256(abi.encode("DeepFamily:Avatar:v1", tokenId)));
    string memory id = Strings.toString(tokenId);
    uint256 digits = bytes(id).length;
    string memory pattern;
    for (uint256 i; i < 8; ++i) {
      uint256 radius = 34 + ((seed >> (16 + i * 8)) & 31);
      pattern = string.concat(
        pattern,
        "<ellipse cx='0' cy='-66' rx='",
        Strings.toString(radius),
        "' ry='68' transform='rotate(",
        Strings.toString(i * 45),
        ")'/>"
      );
    }
    return
      string.concat(
        "<g transform='translate(144 144)' fill='hsl(",
        Strings.toString(seed % 360),
        ",45%,23%)'><circle r='144'/><g fill='none' stroke='#ffda9c' stroke-width='3' transform='rotate(",
        Strings.toString((seed >> 8) % 45),
        ")'>",
        pattern,
        "</g><circle r='82' stroke='#ffda9c' stroke-width='3'/>",
        "<text text-anchor='middle' y='.35em' fill='#fff5dd' font-family='sans-serif' font-weight='bold' font-size='",
        Strings.toString(digits <= 2 ? 96 : 216 / digits),
        "'>",
        id,
        "</text></g>"
      );
  }
}
