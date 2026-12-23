/**
 * RESEARCH ONLY. An experimental one-shot HPKE fixture, not a DeepFamily wire format.
 * Do not use with real wallets or identities. The PQ HPKE extension is still a draft.
 */
import { CipherSuite, HkdfSha384, Aes256Gcm } from '@hpke/core';
import { MlKem1024 } from '@hpke/ml-kem';
import { ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { draftKemSeed } from './draft-derive.mjs';

const s = crypto.subtle;
const utf8 = (x) => new TextEncoder().encode(x);
const bytes = (x) => new Uint8Array(x);
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
const magic = Uint8Array.of(0x44, 0x46, 0x58, 0x52, 2, 0, 0x42, 0, 2, 0, 2);
const info = utf8('DeepFamily:research-only:Receive-HPKE:2');
const seedDomain = utf8('DeepFamily:research-only:Receive-View-IKM:ML-KEM-1024:v2');
const seedSalt = utf8('DeepFamily:research-only:Root-KDF:v2');
const identifier = (v, n, name) => {
  if (!(v instanceof Uint8Array) || v.length !== n) throw new TypeError(name);
  return v.slice();
};
const same = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};
const integer = (v, min, max, name) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new TypeError(name);
  return v;
};
function contextBytes(context) {
  if (!context || typeof context.chainId !== 'bigint' || context.chainId < 1n || context.chainId > (1n << 64n) - 1n)
    throw new TypeError('chainId');
  const chain = new Uint8Array(8);
  new DataView(chain.buffer).setBigUint64(0, context.chainId);
  return concat(magic, chain, identifier(context.consumer, 20, 'consumer'),
    Uint8Array.of(integer(context.kind, 0, 2, 'kind'), integer(context.slot, 0, 1, 'slot')),
    identifier(context.recordId, 32, 'recordId'), identifier(context.recordBinding, 32, 'recordBinding'));
}
export function suite() { return new CipherSuite({ kem: new MlKem1024(), kdf: new HkdfSha384(), aead: new Aes256Gcm() }); }
export async function deriveViewSeed(randomRoot) {
  // Dedicated application IKM, then the draft-specific labeled SHAKE256 derivation.
  // This supersedes the old research-only raw-seed fixture; no fallback to v1.
  const root = identifier(randomRoot, 32, 'synthetic random root');
  try {
    const ikm = await s.importKey('raw', root, 'HKDF', false, ['deriveBits']);
    const dedicated = bytes(await s.deriveBits({ name: 'HKDF', hash: 'SHA-512', salt: seedSalt, info: seedDomain }, ikm, 256));
    try { return draftKemSeed(dedicated); } finally { dedicated.fill(0); }
  } finally { root.fill(0); }
}
export async function publicFromRoot(randomRoot) {
  const seed = await deriveViewSeed(randomRoot);
  try {
    const k = ml_kem1024.keygen(seed);
    try { return k.publicKey.slice(); } finally { k.secretKey.fill(0); }
  } finally { seed.fill(0); }
}
export async function sealForResearch(publicKey, context, payload) {
  // HPKE Base mode does not authenticate the sender. This fixture does not
  // replace the existing issuer/presentation proofs or application authorization.
  const pk = identifier(publicKey, 1568, 'public key');
  if (!(payload instanceof Uint8Array) || payload.length > 65536) throw new TypeError('research payload');
  const aad = contextBytes(context);
  const snapshot = payload.slice();
  let body;
  try {
    const hpke = suite();
    const recipientPublicKey = await hpke.kem.deserializePublicKey(pk);
    const sender = await hpke.createSenderContext({ recipientPublicKey, info });
    // Bind recipient key inside authenticated plaintext, never as a public key ID.
    // This is an experiment, not a proven robust envelope.
    const digest = bytes(await s.digest('SHA-256', pk));
    body = concat(digest, snapshot);
    const ct = bytes(await sender.seal(body, aad));
    return concat(magic, bytes(sender.enc), ct);
  } finally { snapshot.fill(0); body?.fill(0); }
}
export async function openForResearch(randomRoot, context, envelope) {
  const aad = contextBytes(context);
  if (!(envelope instanceof Uint8Array) || envelope.length < magic.length + 1568 + 32 + 16 ||
      envelope.length > magic.length + 1568 + 32 + 65536 + 16 ||
      !same(envelope.subarray(0, magic.length), magic)) return null;
  // Snapshot mutable caller buffers before any asynchronous operation.
  const frame = envelope.slice();
  const seed = await deriveViewSeed(randomRoot);
  try {
    const k = ml_kem1024.keygen(seed);
    try {
      const hpke = suite();
      // Import the exact draft-derived FIPS 203 seed directly, never the library's
      // draft-incompatible deriveKeyPair method.
      const rawSeed = seed.slice();
      let opened;
      try {
        const recipientKey = await hpke.kem.deserializePrivateKey(rawSeed);
        const recipient = await hpke.createRecipientContext({
          recipientKey, enc: frame.slice(magic.length, magic.length + 1568), info
        });
        opened = bytes(await recipient.open(frame.slice(magic.length + 1568), aad));
        const expected = bytes(await s.digest('SHA-256', k.publicKey));
        if (opened.length < 32 || !same(opened.subarray(0, 32), expected)) return null;
        return opened.slice(32);
      } catch (e) {
        // Fixture only: HPKE rejection is not a successful read. A production
        // scanner MUST distinguish runtime errors from unrelated/invalid records.
        if (['OpenError','DecapError','ValidationError','DeserializeError'].includes(e?.name) ||
            ['OpenError','DecapError','ValidationError','DeserializeError'].includes(e?.constructor?.name)) return null;
        throw e;
      } finally { opened?.fill(0); rawSeed.fill(0); }
    } finally { k.secretKey.fill(0); }
  } finally { seed.fill(0); }
}
