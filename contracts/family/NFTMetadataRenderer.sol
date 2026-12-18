// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {NFTTypes} from "./NFTTypes.sol";

/// @dev Render one token's immutable profile. No person-wide history or external URI is consulted.
library NFTMetadataRenderer {
  using Strings for string;

  function tokenURI(
    uint256 tokenId,
    NFTTypes.NFTProfile memory profile,
    bytes memory jpeg,
    string memory description
  ) internal pure returns (string memory) {
    string memory label = profile.disclosureMask & NFTTypes.DISCLOSE_FULL_NAME != 0
      ? profile.identity.fullName
      : "";
    if (bytes(label).length == 0) label = profile.nickname;
    if (bytes(label).length == 0) label = string.concat("#", Strings.toString(tokenId));
    bytes memory metadata = abi.encodePacked(
      "{\"name\":\"",
      label.escapeJSON(),
      "\"",
      bytes(description).length == 0
        ? ""
        : string.concat(",\"description\":\"", description.escapeJSON(), "\""),
      _image(jpeg),
      _attributes(profile),
      "}"
    );
    return string.concat("data:application/json;base64,", Base64.encode(metadata));
  }

  function _image(bytes memory jpeg) private pure returns (string memory) {
    if (jpeg.length == 0) return "";
    bytes memory svg = abi.encodePacked(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 288 288'>",
      "<image width='288' height='288' href='data:image/jpeg;base64,",
      Base64.encode(jpeg),
      "'/></svg>"
    );
    return string.concat(",\"image\":\"data:image/svg+xml;base64,", Base64.encode(svg), "\"");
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
    if (mask & NFTTypes.DISCLOSE_FULL_NAME != 0) out = _trait(out, "Full Name", id.fullName);
    if (bytes(profile.nickname).length > 0) out = _trait(out, "Nickname", profile.nickname);
    if (mask & NFTTypes.DISCLOSE_GENDER != 0) out = _trait(out, "Gender", _gender(id.gender));
    out = _date(
      out,
      "Birth",
      (mask >> 2) & 7,
      id.birthYear,
      id.birthMonth,
      id.birthDay,
      id.isBirthBC
    );
    if (mask & NFTTypes.DISCLOSE_BIRTH_PLACE != 0)
      out = _trait(out, "Birth Place", extra.birthPlace);
    out = _date(
      out,
      "Death",
      (mask >> 6) & 7,
      extra.deathYear,
      extra.deathMonth,
      extra.deathDay,
      extra.isDeathBC
    );
    if (mask & NFTTypes.DISCLOSE_DEATH_PLACE != 0)
      out = _trait(out, "Death Place", extra.deathPlace);
    if (bytes(out).length != 0) out = string.concat(",\"attributes\":[", out, "]");
  }

  function _gender(uint8 gender) private pure returns (string memory) {
    if (gender == 0) return "Unknown";
    if (gender == 1) return "Male";
    if (gender == 2) return "Female";
    if (gender == 3) return "Other";
    return string.concat("Custom (", Strings.toString(gender), ")");
  }

  // Date bits are year, month, day. Keep non-contiguous fields and explicit
  // unknowns separate so a missing component never acquires a value.
  function _date(
    string memory out,
    string memory kind,
    uint256 bits,
    uint16 year,
    uint8 month,
    uint8 day,
    bool bc
  ) private pure returns (string memory) {
    if (bits == 0) return out;
    if (bits == 6 && month != 0 && day != 0) {
      return
        _trait(
          out,
          string.concat(kind, " Month and Day"),
          string.concat(_twoDigits(month), "-", _twoDigits(day))
        );
    }
    if (year != 0 && month != 0 && (bits == 3 || (bits == 7 && day != 0))) {
      string memory date = string.concat(Strings.toString(year), "-", _twoDigits(month));
      if (bits == 7) date = string.concat(date, "-", _twoDigits(day));
      return _trait(out, string.concat(kind, " Date"), bc ? string.concat(date, " BC") : date);
    }
    if (bits & 1 != 0) out = _trait(out, string.concat(kind, " Year"), _year(year, bc));
    if (bits & 2 != 0) out = _trait(out, string.concat(kind, " Month"), _number(month));
    if (bits & 4 != 0) out = _trait(out, string.concat(kind, " Day"), _number(day));
    return out;
  }

  function _twoDigits(uint8 value) private pure returns (string memory) {
    return string.concat(value < 10 ? "0" : "", Strings.toString(value));
  }

  function _year(uint16 year, bool bc) private pure returns (string memory) {
    if (year == 0) return "Unknown";
    return string.concat(Strings.toString(year), bc ? " BC" : "");
  }

  function _number(uint256 value) private pure returns (string memory) {
    return value == 0 ? "Unknown" : Strings.toString(value);
  }

  function _trait(
    string memory out,
    string memory key,
    string memory value
  ) private pure returns (string memory) {
    return
      string.concat(
        out,
        bytes(out).length == 0 ? "" : ",",
        "{\"trait_type\":\"",
        key,
        "\",\"value\":\"",
        bytes(value).length == 0 ? "Unknown" : value.escapeJSON(),
        "\"}"
      );
  }
}
