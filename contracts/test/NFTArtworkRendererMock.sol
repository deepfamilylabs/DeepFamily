// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {INFTArtworkRenderer} from "../interfaces/INFTArtworkRenderer.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";

contract NFTArtworkRendererMock is INFTArtworkRenderer {
  function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
    return
      interfaceId == type(INFTArtworkRenderer).interfaceId ||
      interfaceId == type(IERC165).interfaceId;
  }

  function image(
    uint256,
    IDeepFamilyArchive.BlobRef calldata avatar
  ) external pure returns (bytes memory) {
    return
      abi.encodePacked(
        "<svg xmlns=\"http://www.w3.org/2000/svg\"><title>",
        avatar.payloadLength == 0 ? "generated" : "uploaded",
        "</title></svg>"
      );
  }
}
