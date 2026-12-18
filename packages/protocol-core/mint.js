import { AbiCoder, keccak256 } from "ethers";
import { SNARK_SCALAR_FIELD } from "./constants.js";
import { assertUnicodeScalarString, bigintFrom, utf8Bytes } from "./bytes.js";
import { canonicalizeFullName, trimUnicodeWhiteSpace } from "./canonical.js";
import { protocolAssert } from "./errors.js";

const abi = AbiCoder.defaultAbiCoder();
const profileType =
  "tuple(string nickname,uint256 disclosureMask,tuple(string fullName,uint8 gender,bool isBirthBC,uint16 birthYear,uint8 birthMonth,uint8 birthDay) identity,tuple(string birthPlace,bool isDeathBC,uint16 deathYear,uint8 deathMonth,uint8 deathDay,string deathPlace) supplement)";

// Incomplete dates keep their unknown components. Year 1 BCE is astronomical year 0.
export function isValidPartialDate(year, month, day, bc = false) {
  if (
    ![year, month, day].every(Number.isInteger) ||
    year < 0 ||
    year > 65535 ||
    month < 0 ||
    month > 12 ||
    day < 0 ||
    day > 31
  )
    return false;
  if (month === 2) {
    const y = bc ? 1 - year : year;
    const leap = !year || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0));
    return day <= (leap ? 29 : 28);
  }
  return day < 31 || ![4, 6, 9, 11].includes(month);
}

function textField(value, limit, label) {
  assertUnicodeScalarString(value, label);
  protocolAssert(
    utf8Bytes(value).length <= limit,
    "INVALID_MINT_TEXT",
    label + " exceeds UTF-8 limit",
  );
  return value;
}

// Only this projection may leave the local proving environment. Never spread form inputs.
export function buildMintProfile({ nickname = "", disclosureMask = 0, identity, supplement = {} }) {
  const mask = Number(bigintFrom(disclosureMask, "disclosureMask", 1023n));
  const visible = (bit) => (mask & (1 << bit)) !== 0;
  const number = (bit, value, max) =>
    visible(bit) ? Number(bigintFrom(value ?? 0, "public field", BigInt(max))) : 0;
  const profile = {
    nickname: textField(trimUnicodeWhiteSpace(nickname), 128, "nickname"),
    disclosureMask: mask,
    identity: {
      fullName: visible(0) ? canonicalizeFullName(identity.fullName) : "",
      gender: number(1, identity.gender, 255),
      isBirthBC: visible(2) && identity.isBirthBC === true,
      birthYear: number(2, identity.birthYear, 65535),
      birthMonth: number(3, identity.birthMonth, 12),
      birthDay: number(4, identity.birthDay, 31),
    },
    supplement: {
      birthPlace: visible(5) ? textField(supplement.birthPlace ?? "", 256, "birthPlace") : "",
      isDeathBC: visible(6) && supplement.isDeathBC === true,
      deathYear: number(6, supplement.deathYear, 65535),
      deathMonth: number(7, supplement.deathMonth, 12),
      deathDay: number(8, supplement.deathDay, 31),
      deathPlace: visible(9) ? textField(supplement.deathPlace ?? "", 256, "deathPlace") : "",
    },
  };
  const i = profile.identity;
  const s = profile.supplement;
  protocolAssert(
    isValidPartialDate(i.birthYear, i.birthMonth, i.birthDay, i.isBirthBC),
    "INVALID_BIRTH_DATE",
    "Invalid birth date",
  );
  protocolAssert(
    isValidPartialDate(s.deathYear, s.deathMonth, s.deathDay, s.isDeathBC),
    "INVALID_DEATH_DATE",
    "Invalid death date",
  );
  return profile;
}

export function mintBirthCutoff(timestampSeconds) {
  const date = new Date(Number(timestampSeconds) * 1000);
  protocolAssert(Number.isFinite(date.valueOf()), "INVALID_MINT_TIME", "Invalid chain timestamp");
  return (date.getUTCFullYear() - 18) * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
}

export function computeMintContextField({
  chainId,
  contractAddress,
  versionIndex,
  profile,
  avatar,
  storyPayloadHash,
}) {
  return (
    BigInt(
      keccak256(
        abi.encode(
          ["uint256", "address", "uint256", "bytes32", "bytes32", "bytes32"],
          [
            chainId,
            contractAddress,
            versionIndex,
            keccak256(abi.encode([profileType], [profile])),
            keccak256(avatar),
            storyPayloadHash,
          ],
        ),
      ),
    ) % SNARK_SCALAR_FIELD
  );
}
