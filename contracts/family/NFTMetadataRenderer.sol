// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {NFTTypes} from "./NFTTypes.sol";
import {INFTArtworkRenderer} from "../interfaces/INFTArtworkRenderer.sol";

/// @dev Render one token's immutable profile. No person-wide history or external URI is consulted.
library NFTMetadataRenderer {
  using Strings for string;

  function tokenURI(
    uint256 tokenId,
    NFTTypes.NFTProfile memory profile,
    INFTArtworkRenderer artworkRenderer
  ) internal view returns (string memory) {
    string memory label = profile.nickname;
    if (bytes(label).length == 0 && profile.disclosureMask & NFTTypes.DISCLOSE_FULL_NAME != 0) {
      label = profile.identity.fullName;
    }
    string memory serial = string.concat("DeepFamily #", Strings.toString(tokenId));
    string memory image;
    if (profile.avatar.payloadLength != 0) {
      image = string.concat(
        "\"image\":\"data:image/svg+xml;base64,",
        Base64.encode(artworkRenderer.image(tokenId, profile.avatar)),
        "\","
      );
    }
    bytes memory metadata = abi.encodePacked(
      "{\"name\":\"",
      bytes(label).length == 0 ? serial : label.escapeJSON(),
      "\",\"description\":\"",
      serial,
      ". The identity commitment was verified at mint. Nickname, portrait and supplemental details are self-reported.\",",
      image,
      "\"attributes\":[{\"trait_type\":\"Token ID\",\"value\":\"",
      Strings.toString(tokenId),
      "\"}",
      _attributes(profile),
      "]}"
    );
    return string.concat("data:application/json;base64,", Base64.encode(metadata));
  }

  /// @dev Solidity strings may contain arbitrary bytes. Reject malformed UTF-8 before storing
  /// public names and places, including overlong sequences, surrogates and values above U+10FFFF.
  function validateText(string memory text) internal pure returns (bool) {
    bytes memory data = bytes(text);
    for (uint256 i; i < data.length; ) {
      uint8 lead = uint8(data[i++]);
      if (lead < 0x80) continue;
      if (lead < 0xc2 || lead > 0xf4) return false;
      uint256 end = i +
        (
          lead < 0xe0
            ? 1
            : lead < 0xf0
              ? 2
              : 3
        );
      if (end > data.length) return false;
      uint8 next = uint8(data[i]);
      if (
        (lead == 0xe0 && next < 0xa0) ||
        (lead == 0xed && next >= 0xa0) ||
        (lead == 0xf0 && next < 0x90) ||
        (lead == 0xf4 && next >= 0x90)
      ) return false;
      while (i < end) {
        if (uint8(data[i++]) & 0xc0 != 0x80) return false;
      }
    }
    return true;
  }

  function _attributes(
    NFTTypes.NFTProfile memory profile
  ) private pure returns (string memory out) {
    uint256 mask = profile.disclosureMask;
    NFTTypes.DisclosedIdentity memory id = profile.identity;
    NFTTypes.NFTSupplement memory extra = profile.supplement;
    if (bytes(profile.nickname).length > 0) out = _trait("Nickname", profile.nickname);
    if (mask & NFTTypes.DISCLOSE_FULL_NAME != 0)
      out = string.concat(out, _trait("Full Name", id.fullName));
    if (mask & NFTTypes.DISCLOSE_GENDER != 0)
      out = string.concat(out, _trait("Gender", _number(id.gender)));
    if (mask & NFTTypes.DISCLOSE_BIRTH_YEAR != 0)
      out = string.concat(out, _trait("Birth Year", _year(id.birthYear, id.isBirthBC)));
    if (mask & NFTTypes.DISCLOSE_BIRTH_MONTH != 0)
      out = string.concat(out, _trait("Birth Month", _number(id.birthMonth)));
    if (mask & NFTTypes.DISCLOSE_BIRTH_DAY != 0)
      out = string.concat(out, _trait("Birth Day", _number(id.birthDay)));
    if (mask & NFTTypes.DISCLOSE_BIRTH_PLACE != 0)
      out = string.concat(out, _trait("Birth Place", extra.birthPlace));
    if (mask & NFTTypes.DISCLOSE_DEATH_YEAR != 0)
      out = string.concat(out, _trait("Death Year", _year(extra.deathYear, extra.isDeathBC)));
    if (mask & NFTTypes.DISCLOSE_DEATH_MONTH != 0)
      out = string.concat(out, _trait("Death Month", _number(extra.deathMonth)));
    if (mask & NFTTypes.DISCLOSE_DEATH_DAY != 0)
      out = string.concat(out, _trait("Death Day", _number(extra.deathDay)));
    if (mask & NFTTypes.DISCLOSE_DEATH_PLACE != 0)
      out = string.concat(out, _trait("Death Place", extra.deathPlace));
  }

  function _year(uint16 year, bool bc) private pure returns (string memory) {
    if (year == 0) return "Unknown";
    return string.concat(Strings.toString(year), bc ? " BC" : "");
  }

  function _number(uint256 value) private pure returns (string memory) {
    return value == 0 ? "Unknown" : Strings.toString(value);
  }

  function _trait(string memory key, string memory value) private pure returns (string memory) {
    return
      string.concat(
        ",{\"trait_type\":\"",
        key,
        "\",\"value\":\"",
        bytes(value).length == 0 ? "Unknown" : value.escapeJSON(),
        "\"}"
      );
  }
}
