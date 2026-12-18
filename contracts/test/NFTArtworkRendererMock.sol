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
    // A metadata request without a portrait must never invoke the renderer.
    assert(avatar.payloadLength != 0);
    return "<svg xmlns=\"http://www.w3.org/2000/svg\"><title>uploaded</title></svg>";
  }
}
