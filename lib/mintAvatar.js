import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

const MAX_BYTES = 16 * 1024;
const JFIF = Buffer.from("JFIF\0");

function checkSize(size) {
  if (size > MAX_BYTES) throw new Error("Avatar must fit in 16 KiB");
}

// Mirror FamilyLogicLib's JPEG marker checks and inspect every scan locally.
// Metadata between scans of a progressive JPEG would otherwise reach the RPC.
function checkJpeg(bytes) {
  const invalid = new Error(
    "Avatar must be a metadata-free 256x256 JPEG (no EXIF, profiles or comments)",
  );
  const end = bytes.length - 2;
  if (bytes.length < 16 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(end) !== 0xffd9)
    throw invalid;

  let pos = 2;
  let frame = false;
  while (pos + 4 <= end) {
    if (bytes[pos] !== 0xff) throw invalid;
    const marker = bytes[pos + 1];
    pos += 2;
    const length = bytes.readUInt16BE(pos);
    if (length < 2 || pos + length > end) throw invalid;
    if (marker === 0xe0) {
      // Permit only a standard JFIF header without an embedded thumbnail.
      if (
        pos !== 4 ||
        length !== 16 ||
        !bytes.subarray(pos + 2, pos + 7).equals(JFIF) ||
        bytes.readUInt16BE(pos + 14) !== 0
      )
        throw invalid;
    } else if (marker === 0xc0 || marker === 0xc2) {
      if (
        frame ||
        length < 11 ||
        length !== 8 + 3 * bytes[pos + 7] ||
        bytes.readUInt16BE(pos + 3) !== 256 ||
        bytes.readUInt16BE(pos + 5) !== 256
      )
        throw invalid;
      frame = true;
    } else if (marker === 0xda) {
      if (!frame || length < 8 || length !== 6 + 2 * bytes[pos + 2]) throw invalid;
      pos += length;
      const start = pos;
      while (pos < end) {
        if (bytes[pos] !== 0xff) {
          pos++;
          continue;
        }
        const next = bytes[pos + 1];
        // Escaped 0xff and restart markers are part of the compressed scan.
        if (next !== 0 && (next < 0xd0 || next > 0xd7)) break;
        pos += 2;
      }
      if (pos === start) throw invalid;
      if (pos === end) return;
      continue;
    } else if (marker !== 0xdb && marker !== 0xc4 && marker !== 0xdd) {
      throw invalid;
    }
    pos += length;
  }
  throw invalid;
}

export function normalizeMintAvatar(avatar) {
  if (typeof avatar === "string") {
    checkSize((avatar.length - 2) / 2);
    if (!/^0x(?:[\da-fA-F]{2})*$/.test(avatar)) throw new Error("Invalid avatar hex data");
  } else if (avatar instanceof Uint8Array) {
    checkSize(avatar.byteLength);
  } else {
    throw new Error("Avatar must be JPEG bytes or a hex string");
  }
  const bytes =
    typeof avatar === "string" ? Buffer.from(avatar.slice(2), "hex") : Buffer.from(avatar);
  if (bytes.length === 0) return "0x";
  checkJpeg(bytes);
  return "0x" + bytes.toString("hex");
}

export function readMintAvatarFile(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || !info.size) throw new Error("Avatar must be a non-empty JPEG file");
    checkSize(info.size);
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw new Error("Incomplete avatar file");
      offset += count;
    }
    return normalizeMintAvatar(bytes);
  } finally {
    closeSync(fd);
  }
}
