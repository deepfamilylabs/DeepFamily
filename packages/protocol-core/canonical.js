import { MAX_FULL_NAME_UTF8_BYTES } from "./constants.js";
import { assertUnicodeScalarString, utf8Bytes } from "./bytes.js";
import { protocolAssert } from "./errors.js";

// Unicode White_Space property, frozen by the v1 release manifest. The set is
// unchanged in Unicode 17.0 and is written explicitly so host RegExp tables do
// not silently redefine identity canonicalization.
export const UNICODE_WHITE_SPACE_VERSION = "17.0.0";
const UNICODE_WHITE_SPACE_CHARACTER =
  /[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/u;
const UNICODE_WHITE_SPACE_ONLY =
  /^[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/u;

/** Trim only the frozen White_Space set; preserve every interior code point. */
export function trimUnicodeWhiteSpace(value, label = "string") {
  protocolAssert(typeof value === "string", "INVALID_STRING", `${label} must be a string`);
  assertUnicodeScalarString(value, label);
  // Every White_Space character is in the BMP. Scan the edges in linear time;
  // an unanchored trailing-whitespace regex can backtrack over long interior runs.
  let start = 0;
  let end = value.length;
  while (start < end && UNICODE_WHITE_SPACE_CHARACTER.test(value[start])) start += 1;
  while (end > start && UNICODE_WHITE_SPACE_CHARACTER.test(value[end - 1])) end -= 1;
  return value.slice(start, end);
}

export function canonicalizeFullName(value) {
  protocolAssert(typeof value === "string", "INVALID_FULL_NAME", "fullName must be a string");
  const trimmed = trimUnicodeWhiteSpace(value, "fullName");
  protocolAssert(trimmed.length > 0, "EMPTY_FULL_NAME", "Canonical fullName cannot be empty");
  protocolAssert(
    utf8Bytes(trimmed).length <= MAX_FULL_NAME_UTF8_BYTES,
    "FULL_NAME_TOO_LARGE",
    `Canonical fullName exceeds ${MAX_FULL_NAME_UTF8_BYTES} UTF-8 bytes`,
  );
  return trimmed;
}

/** Tests the release-frozen Unicode 17 White_Space set without host tables. */
export function isUnicodeWhiteSpaceOnly(value) {
  protocolAssert(typeof value === "string", "INVALID_STRING", "value must be a string");
  assertUnicodeScalarString(value, "value");
  return UNICODE_WHITE_SPACE_ONLY.test(value);
}

export function escapeCanonicalJsonString(value) {
  assertUnicodeScalarString(value);
  let output = '"';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    switch (code) {
      case 0x08:
        output += "\\b";
        break;
      case 0x09:
        output += "\\t";
        break;
      case 0x0a:
        output += "\\n";
        break;
      case 0x0c:
        output += "\\f";
        break;
      case 0x0d:
        output += "\\r";
        break;
      case 0x22:
        output += '\\"';
        break;
      case 0x5c:
        output += "\\\\";
        break;
      default:
        if (code <= 0x1f) {
          output += `\\u${code.toString(16).padStart(4, "0")}`;
        } else if (code >= 0xd800 && code <= 0xdbff) {
          output += value.slice(index, index + 2);
          index += 1;
        } else {
          output += value[index];
        }
    }
  }
  return `${output}"`;
}
