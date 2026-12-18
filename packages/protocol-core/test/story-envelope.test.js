import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { hexlify, keccak256 } from "ethers";
import {
  encodeStoryRecord,
  decodeStoryRecord,
  encodeCanonicalStoryRecord,
  inspectStoryEnvelope,
  readStoryRecord,
  biographyDescription,
  STORY_ENVELOPE_HEADER_BYTES,
  STORY_ENVELOPE_SCHEMA_ID,
  STORY_BIOGRAPHY_SCHEMA_ID,
} from "../index.js";

const input = {
  title: "  传记标题😀 e\u0301\n  ",
  content: '  中文\r\n\n😀 e\u0301 "引号" \\路径\t  ',
  recordType: 1,
  attachmentURI: "ipfs://test",
};
test("only mint biographies add a bounded UTF-8 description before the original gzip member", () => {
  const ordinary = inspectStoryEnvelope(encodeStoryRecord(input));
  assert.equal(ordinary.flags, 0);
  assert.equal(ordinary.descriptionBytes, undefined);
  for (const [content, expected] of [
    [input.content, input.content],
    ["a".repeat(512), "a".repeat(512)],
    ["a".repeat(513), "a".repeat(509) + "…"],
    ["甲".repeat(170) + "é", "甲".repeat(170) + "é"],
    ["甲".repeat(170) + "乙", "甲".repeat(169) + "…"],
    ["a".repeat(506) + "🌳🌳", "a".repeat(506) + "…"],
  ]) {
    const record = { ...input, recordType: 0, content };
    const payload = encodeStoryRecord(record);
    const envelope = inspectStoryEnvelope(payload);
    assert.equal(envelope.flags, 1);
    assert.equal(biographyDescription(content), expected);
    assert.equal(hexlify(envelope.descriptionBytes), hexlify(Buffer.from(expected)));
    assert.equal(hexlify(envelope.body.subarray(0, 4)), "0x1f8b0800");
    assert.equal(decodeStoryRecord(payload).content, content);
    const legacy = Buffer.concat([payload.subarray(0, STORY_ENVELOPE_HEADER_BYTES), envelope.body]);
    legacy[7] = 0;
    assert.equal(decodeStoryRecord(legacy).content, content);
    assert.equal(inspectStoryEnvelope(legacy).descriptionBytes, undefined);
  }
});

test("rejects invalid lengths, mismatched excerpts and description flags on ordinary records", () => {
  const payload = encodeStoryRecord({ ...input, recordType: 0 });
  const header = STORY_ENVELOPE_HEADER_BYTES;
  for (const length of [0, 513, payload.length]) {
    const changed = payload.slice();
    new DataView(changed.buffer).setUint16(header, length);
    assert.throws(() => decodeStoryRecord(changed), { code: "INVALID_BIOGRAPHY_DESCRIPTION" });
  }
  const tampered = payload.slice();
  tampered[header + 2] ^= 1;
  assert.throws(() => decodeStoryRecord(tampered), { code: "BIOGRAPHY_DESCRIPTION_MISMATCH" });
  const ordinary = encodeStoryRecord(input);
  const changed = Buffer.concat([
    ordinary.subarray(0, header),
    payload.subarray(header, header + 2 + inspectStoryEnvelope(payload).descriptionBytes.length),
    ordinary.subarray(header),
  ]);
  changed[7] = 1;
  assert.throws(() => decodeStoryRecord(changed), { code: "BIOGRAPHY_DESCRIPTION_MISMATCH" });
});

test("public writes always gzip, including a short record that grows; exact source survives", () => {
  const payload = encodeStoryRecord(input);
  const header = inspectStoryEnvelope(payload);
  assert.equal(header.compressionSuite, 1);
  assert.equal(header.originalHash, keccak256(encodeCanonicalStoryRecord(input)));
  assert.equal(header.originalLength, encodeCanonicalStoryRecord(input).length);
  assert.deepEqual(decodeStoryRecord(payload), { schema: "deepfamily/story-record@1.0", ...input });
  assert.throws(
    () => encodeStoryRecord(input, { compressionSuite: 0 }),
    (error) => error.code === "UNSUPPORTED_STORY_COMPRESSION",
  );
  assert.throws(() => encodeStoryRecord(input, { compressionSuite: 2 }));
});
test("public envelope rejects corruption, truncation, false original lengths and hashes", () => {
  const payload = encodeStoryRecord(input);
  for (const offset of [0, 8, 15, 16, 47, payload.length - 1]) {
    const changed = payload.slice();
    changed[offset] ^= 1;
    assert.throws(() => decodeStoryRecord(changed), `offset ${offset}`);
  }
  for (const length of [0, 7, 20, 47, payload.length - 1])
    assert.throws(() => decodeStoryRecord(payload.slice(0, length)));
  const extra = new Uint8Array(payload.length + 1);
  extra.set(payload);
  assert.throws(() => decodeStoryRecord(extra));
});
test("public records have their own resource bound and can exceed private metadata's 1 MiB", () => {
  const record = { ...input, content: "长传记".repeat(120_000) };
  const payload = encodeStoryRecord(record);
  assert.ok(inspectStoryEnvelope(payload).originalLength > 1_048_576);
  assert.equal(decodeStoryRecord(payload).content, record.content);
  const large = payload.slice();
  new DataView(large.buffer).setBigUint64(8, 16_777_217n);
  assert.throws(
    () => decodeStoryRecord(large),
    (error) => error.code === "STORY_PLAINTEXT_TOO_LARGE",
  );
});
const pointer = "0x1111111111111111111111111111111111111111";
async function read(payload, schemaId = STORY_ENVELOPE_SCHEMA_ID) {
  return readStoryRecord({
    recordRef: {
      schemaId,
      author: pointer,
      timestamp: 1,
      blob: {
        pointer,
        payloadLength: payload.length,
        segmentCount: 1,
        payloadHash: keccak256(payload),
      },
    },
    getCode: async () => `0x00${hexlify(payload).slice(2)}`,
  });
}
test("unknown future compression/format stays verified raw; reserved biography source is enforced", async () => {
  const payload = encodeStoryRecord(input);
  for (const offset of [4, 5, 6, 7]) {
    const future = payload.slice();
    future[offset] = 99;
    const result = await read(future);
    assert.equal(result.decoded, null);
    assert.ok(result.unsupportedReason);
    assert.deepEqual(result.payload, future);
  }
  const biography = encodeStoryRecord({ ...input, recordType: 0 });
  assert.equal((await read(biography, STORY_BIOGRAPHY_SCHEMA_ID)).decoded.recordType, 0);
  await assert.rejects(
    read(biography),
    (error) => error.code === "STORY_RECORD_TYPE_SCHEMA_MISMATCH",
  );
  await assert.rejects(
    read(payload, STORY_BIOGRAPHY_SCHEMA_ID),
    (error) => error.code === "STORY_RECORD_TYPE_SCHEMA_MISMATCH",
  );
});
test("a gzip body crossing physical segment boundaries reassembles before decompression", async () => {
  const record = { ...input, content: randomBytes(40_000).toString("base64") };
  const payload = encodeStoryRecord(record);
  assert.ok(payload.length > 16_384);
  // Exercise the codec with boundaries through the gzip stream, not Unicode slicing.
  const restored = new Uint8Array(payload.length);
  for (let offset = 0; offset < payload.length; offset += 16_384)
    restored.set(payload.slice(offset, offset + 16_384), offset);
  assert.deepEqual(decodeStoryRecord(restored), {
    schema: "deepfamily/story-record@1.0",
    ...record,
  });
});
