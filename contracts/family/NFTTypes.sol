// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";

library NFTTypes {
  uint256 internal constant DISCLOSE_FULL_NAME = 1;
  uint256 internal constant DISCLOSE_GENDER = 2;
  uint256 internal constant DISCLOSE_BIRTH_YEAR = 4;
  uint256 internal constant DISCLOSE_BIRTH_MONTH = 8;
  uint256 internal constant DISCLOSE_BIRTH_DAY = 16;
  uint256 internal constant DISCLOSE_BIRTH_PLACE = 32;
  uint256 internal constant DISCLOSE_DEATH_YEAR = 64;
  uint256 internal constant DISCLOSE_DEATH_MONTH = 128;
  uint256 internal constant DISCLOSE_DEATH_DAY = 256;
  uint256 internal constant DISCLOSE_DEATH_PLACE = 512;
  uint256 internal constant IDENTITY_MASK = 31;
  uint256 internal constant ALL_FIELDS = 1023;

  struct DisclosedIdentity {
    string fullName;
    uint8 gender;
    bool isBirthBC;
    uint16 birthYear;
    uint8 birthMonth;
    uint8 birthDay;
  }

  struct NFTSupplement {
    string birthPlace;
    bool isDeathBC;
    uint16 deathYear;
    uint8 deathMonth;
    uint8 deathDay;
    string deathPlace;
  }

  struct MintProfile {
    string nickname;
    uint256 disclosureMask;
    DisclosedIdentity identity;
    NFTSupplement supplement;
  }

  // Public signals derived by the contract from the actual mint parameters.
  struct Disclosure {
    uint256 packedDisclosureParams;
    uint256 disclosedNameField;
    uint256 packedDisclosedBirthGender;
    uint256 mintContextField;
  }

  struct Presentation {
    string fullName;
    string nickname;
    bool hasAvatar;
  }

  struct NFTProfile {
    string nickname;
    uint256 disclosureMask;
    DisclosedIdentity identity;
    NFTSupplement supplement;
    IDeepFamilyArchive.BlobRef avatar;
  }
}
