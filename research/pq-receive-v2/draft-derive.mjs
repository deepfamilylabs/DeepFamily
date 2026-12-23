/**
 * Research-only adapter for draft-ietf-hpke-pq-05 §§3–5 and
 * draft-ietf-hpke-hpke-06 §§3,4.4. No new cryptographic primitive.
 * This is not a production key derivation or a generic HPKE implementation.
 */
import { shake256 } from '@noble/hashes/sha3.js';

const utf8 = (s) => new TextEncoder().encode(s);
const u16 = (n) => Uint8Array.of(n >>> 8, n & 255);
const label = utf8('DeriveKeyPair');
const tag = utf8('HPKE-v1KEM');
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
};

// The two supported suite IDs intentionally have different domain separation
// and output sizes. Callers must never give the same dedicated IKM to both.
export function draftKemSeed(ikm, kemId = 0x0042) {
  if (!(ikm instanceof Uint8Array) || ikm.length < 32 || ikm.length > 65535)
    throw new TypeError('dedicated IKM must be 32..65535 bytes');
  if (kemId !== 0x0042 && kemId !== 0x0051) throw new TypeError('unsupported research KEM');
  const L = kemId === 0x0042 ? 64 : 32;
  const framed = concat(ikm, tag, u16(kemId), u16(label.length), label, u16(L));
  try { return shake256(framed, { dkLen: L }); }
  finally { framed.fill(0); }
}
