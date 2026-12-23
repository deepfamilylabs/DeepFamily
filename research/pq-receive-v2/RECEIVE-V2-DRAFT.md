# Receive V2: post-quantum encryption research draft

Status: **research, not a protocol release, not a security proof, not a production
wire format.** Based on DeepFamily dev 88b72b7 and research commit 06cab71.
The selected PQ parameter set is ML-KEM-1024. No deployed verifier, circuit,
production dependency, identity suite, proof artifact or ABI is changed here.

## 1. Baseline and goals

The current `docs/receive-encryption-protocol.md` specifies ordinary receive
Ristretto255 diversified DH, HKDF-SHA256 and AES-256-GCM. A 64-byte diversified
address is committed through two SHA-256 digest limbs. Its digest contributes
to the diversified owner commitment and nonce. Budgets, self outputs, and
donor backup memos use separately scoped X25519 HPKE.
`docs/private-letters.md` specifies the issuer and presentation relationship:
ordinary and Fund credentials authenticate 8/9 hidden or disclosed fields;
stable authorization alias, counter and expiry remain visible to code holders.
`PrivateLetterArchive` writes permanent ciphertext. Shielded pool verifier
and receive verifier addresses are immutable. This is not only a UI encryption
migration.

The V2 candidate must preserve all of the following for new high-entropy-key
records:
- Non-interactive delivery and a single seed-only recovery procedure. A user
  with no local history can find all of their own historical records.
- Separate view and spending authority; possession of viewing material
  must confer no ownership, claim, or transfer authority.
- Confidentiality against recorded ciphertext later seen by a quantum attacker;
  confidentiality and receiver-key anonymity are different properties.
- No stable recipient identifier in the public envelope, no downgrade
  fallback, and unambiguous version, recipient binding, and operation context.
- Reject swapped payload, altered public scope, and mismatched credential
  bindings before display or balance credit; no speculative acceptance.
- Preserve authentic historical read support, without advertising old
  ciphertext as retrospectively PQ protected.

## 2. Important threat-model boundaries

| Adversary / event | Required claim or explicit limit |
| --- | --- |
| Chain observer, including known recipient public keys and complete old receive codes | Need receiver-key indistinguishability of chosen KEM/envelope under the relevant quantum model; no public receiver identifier. Existing visible addresses, amounts, timings, transaction sender, receipt length, version cohorts and other traffic metadata are not hidden by encryption. |
| Code holder | Reusing the same PQ public key links codes seen by that holder. V1 already exposes a stable alias to code holders; no new claim of unlinkability between known credentials. Holders who know the key still should not be able to identify unrelated public ciphertexts by key alone. |
| Malicious sender or recipient | HPKE Base mode is not sender authentication. The sender knows their own destination/message and can voluntarily disclose or watermark it. Encapsulations and keys may be adversarial. Require robustness, canonical validation, context and proof binding, rate/size constraints; do not claim general security from round-trip tests. |
| Later quantum attacker | ML-KEM resists known quantum attacks subject to its assumptions. A future break of ECC does not magically protect previously published V1 ciphertext. Groth16/LinkG16 proof soundness and any privacy claims also need separate analysis and migration. |
| Compromised root/viewing material | Seed-only restoration deliberately allows old data recovery. Loss of the viewing seed can expose old and future viewable records. Root compromise can additionally affect spending keys. No claim of perfect forward secrecy after compromise. |
| Device/worker/timing attack | JS runtime and third-party implementations can leak or copy secrets; byte wiping is best-effort. Production requires audited backend, no secret telemetry, timing/error isolation, worker boundaries, and resource limits. |
| Weak identity or wallet-derived roots | ML-KEM does not increase entropy. The initial prototype is restricted to uniformly random 32-byte independent roots. Do not silently qualify identity mode with empty/weak passphrase or signature-derived recovery as equivalent; design and evaluate those separately. |
| Replay, chain reorg, revocation | Encryption authentication is not transaction acceptance. Replays of authentic old records may decrypt. The contract/reader must check unique message ID/operation, finality/reorg reconciliation, and validate the credential counter and expiry at submission; revocation must not erase access to earlier accepted records. |

Anonymity evidence: Maram and Xagawa, *Post-Quantum Anonymity of Kyber*
(https://eprint.iacr.org/2022/1696) proves results for a particular Kyber
construction in a specified model. Do not extrapolate to the final FIPS 203
implementation, the selected HPKE composition, the full receive proof, or arbitrary
malicious keys without review. Claude's 000012 research discusses the trade-off
between diversified addresses and seed-only scanning; its proposed unlimited
lattice-address construction is experimental and not selected here
(https://github.com/anthropics/crypto-notes/blob/main/notes/000012-pq-zcash/README.md).

## 3. Candidate cryptographic suite

Use a pure-PQ candidate ML-KEM-1024 / HKDF-SHA384 / AES-256-GCM in HPKE Base
mode as the initial benchmark. This is IETF draft-ietf-hpke-pq-05 Appendix A.3,
not a final end-to-end standard for DeepFamily (the KEM itself is FIPS 203).
A.6 defines MLKEM1024-P384 / HKDF-SHA384 / AES-256-GCM as a candidate hybrid.
The traditional component is a hedge against a PQ implementation or assumption
failure for classical attackers, not a way to exceed the NIST Category 5 PQ
parameter set. It adds 97 bytes per key and encapsulation (1665 vs 1568).
Before selecting a hybrid, require a specific proof of receiver anonymity for
the exact combination, including behavior under later ECC compromise. Standard
IND-CCA confidentiality alone does not establish this. Do not combine KEM
secrets manually or duplicate encryption as a fallback.

References:
- https://csrc.nist.gov/pubs/fips/203/final
- https://www.rfc-editor.org/rfc/rfc9180
- https://datatracker.ietf.org/doc/html/draft-ietf-hpke-pq-05
- https://github.com/hpkewg/hpke-pq/blob/main/test-vectors.json

## 4. Deterministic recovery and key separation

Route A: one PQ viewing key per eligible random independent root and suite.
The public key may be shared in several off-chain receive credentials.
Do not expose the public key or a reusable fingerprint in the on-chain record.
A fresh, domain-separated viewing seed derives from the existing high entropy
root, not the spending secret or an ECC scalar. Derive and validate an eligible
root through the existing backup path before creating new credentials, and
freeze exact versioned domains across Node/browser implementations. Do not add
new mnemonic words merely because ML-KEM's seed is 64 bytes: application KDF
expansion preserves root entropy; it does not create 512 bits of entropy.
Key rotation or an epoch alternative must keep recovery semantics; never
implicitly reuse one suite's derivation seed in another.

The current fixture first derives a dedicated 32-byte viewing IKM with an
explicit research-only HKDF-SHA512 domain, then applies the labeled SHAKE256
derivation specified by draft-ietf-hpke-pq-05 §3 and draft-ietf-hpke-hpke-06 §4.4
to obtain the FIPS 203 d||z seed. The prior experimental raw-seed fixture is
superseded. No fallback to it is implemented. The pinned @hpke/ml-kem 0.3.1
function named deriveKeyPair still has raw-seed semantics; the research adapter
compares the actual derived seed and public key against the IETF test vectors
and a second SHAKE implementation (Node/OpenSSL). Import the derived seed
explicitly rather than relying on that incompatible library method. The result
passes the selected A.3 derivation, seal/open and exporter vectors; A.6 hybrid
derivation and KEM vectors match separately. This removes a measurable research
compatibility mismatch but does not make the underlying third-party library
audited or the evolving HPKE draft final. The application root domain remains
a candidate, not a deployed contract.

Reference: https://datatracker.ietf.org/doc/html/draft-ietf-hpke-hpke-06#section-4.4

## 5. Credential and envelope design (next protocol step, not yet implemented)

Ordinary and Fund must remain separate purposes. A V2 ordinary address should
commit the new version, suite identifier, complete PQ public key, counter/expiry,
and fresh address diversifier using canonical length/field encoding. Preserve
the current 2-limb commitment interface where possible, but require an explicit
reviewed V2 issuer and presentation statement; same number of limbs does not
mean same acceptance semantics. Derive the per-code owner nonce from the complete
V2 address commitment, not the stable PQ key by itself. Fund preserves its
separate identity disclosure and fixed budget owner semantics. Presentations
must prove the same V2 issuer fields (alias, counter, expiry, owner, key mode,
key digest and version); check current authorization and execution deadline.
Version/crypto binding must not be merely client-controlled.

For ordinary receives, V1 recovers diversifier and encryption randomness then
reconstructs the recipient address and ephemeral point. HPKE does not expose
an equivalent recoverable sender randomness interface. Do not reproduce an
ad hoc opening check. Instead specify and independently review a V2 recovery
binding: decrypt encrypted metadata, recover the exact V2 address and
diversifier, derive owner/alias binding under the recovered wallet and compare
to authenticated chain metadata. Successful AEAD alone is not proof of
recipient authorization. The new proof statement binds the digest of the true
credential and action ciphertext; the receiver validates the decrypted metadata
against the proof-bound output commitment and context. Never include stable
public-key digest outside ciphertext; avoid cross-purpose linking by design.

Benchmarked fixture only: experimental DFXR version-2 header (not DFLE, not deployed
credential version), explicit suite, 1568-byte encapsulation, encrypted
recipient key digest and payload, and GCM tag. AAD is canonical fixed-width
research context (header, chain ID uint64, consumer address, kind, output slot,
record ID and record binding). No public receiver key ID. This measures
functionality; it does not implement address/owner proof semantics or prove
anonymity. Never deploy DFXR or import test seed domains to the production path.

## 6. Migration, release and acceptance

- Before any mainnet data: freeze reviewed V2 threat model and suite/encoding;
  independently audit anonymity, binding, downgrade and side-channel behavior.
  Pin code, dependencies and known-answer vectors. Benchmark actual Android,
  iOS, Firefox, Chrome and low-memory targets; resource bounds and scanning
  behavior must not silently lose funds or records.
- After proof design: implement new issuer, presentation and affected money/letter
  routes; proof-bound statements fail closed if version/recipient/context
  is inconsistent. Allow historical decode/read where needed, never automatically
  perform V1 encryption because the PQ backend is missing or failed.
- The project owner confirmed no formal release and selected an atomic replacement
  instead of dual-write compatibility. New development deployments should use
  one new verified suite and reject old encryption/proofs. No data deletion or
  deployment is implied; check for any retained testnet funds or required test
  history before resetting a development deployment. Existing immutable
  pool/verifier references cannot be overwritten by the client. No forced move,
  wallet-signing, deployment, contract upgrade, setup rotation or public asset
  upload now. See [REPLACEMENT-PLAN.md](./REPLACEMENT-PLAN.md).
- Before release: test real proof fixtures for ordinary transfer, letters,
  budgets, claims, exits, counter expiry/revocation, fresh restore, malformed
  keys, invalid proof and replay/reorg cases. Independently confirm archival
  and data availability behavior and on-chain gas/storage.
- Broader PQ roadmap includes independent ZK-proof replacement, wallet/governance
  transitions and base chain safety, which remain outside encryption-only V2.

Open decisions: audit/review the adapter and dependency, final standard revision,
pure vs hybrid recipient-anonymity proof, final KDF domains and key rotation,
credential packing/QR transport, bounded browser/mobile scanning costs,
identity mode and migration strategy for each immutable pool/letter route.
