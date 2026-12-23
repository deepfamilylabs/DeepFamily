# Receive V2 clean replacement plan (dev-first, not a deployment)

Owner decision on 2026-12-23: project not formally released; use
ML-KEM-1024 and replace old receive encryption rather than maintain live legacy
compatibility. This plan supersedes the earlier dual-write/migration suggestion,
but not the security review requirements in RECEIVE-V2-DRAFT.md. The user has not
authorized deletion of test data or migration of any deployed funds. Verify actual
testnet/deployment usage before intentionally resetting anything.

## Security targets and what they do not mean

ML-KEM-1024 is the FIPS 203 Category 5 parameter set, not 1024-bit RSA and not a
guarantee of "256 quantum bits" for every protocol component. AES-256-GCM protects
the resolved KEM secret when used with a correct HPKE schedule and nonce handling.
A high entropy 32-byte random root, key separation, authenticated context,
recipient anonymity, and implementation hardening are distinct properties.

Where a primitive is secured by generic hashing, the output width and use
(preimage vs collision vs keyed PRF) are different security parameters.
For example, a 256-bit generic hash does not provide 256-bit collision
resistance even classically; quantum collision bounds require a separate model.
Current Poseidon commitments are single BN254 scalar-field values, and several
inputs reduce full digests into that field. Rehashing a former commitment or
reducing a larger digest to a single old field does not create stronger binding.
Do not claim Category 5 for all DeepFamily based on the KEM.

For the V2 address binding, evaluate SHA-512 with four canonical, ordered
128-bit limbs to keep the complete digest at the proof boundary, versus existing
two 128-bit limbs. This is a *research design candidate*, not a frozen digest
or public-signal layout. A four-limb candidate affects receive and Fund issuer,
presentation, business proof, owner authorization, note commitment and contract
adapter ABI. A wider digest must be used throughout the bound statement, rather
than silently truncated before final commitment. The field-width and hash
construction still constrain overall protocol security. Determine the intended
security level for identity, notes, nullifiers, Merkle commitments and privacy,
then choose appropriate field-independent encodings and post-quantum proving
systems. Until Groth16 and LinkG16 are replaced, proof soundness is not
post-quantum even if new ciphertext is.

Do not retain a publicly recognizable recipient ID or a public stable key
fingerprint for faster discovery. If performance ultimately necessitates
lookup hints or epochs, evaluate privacy leakage explicitly; never add them
as an unreviewed optimization.

## Actual dev replacement map

All paths below refer to the reviewed dev baseline at 88b72b7; read current
branch before implementation. Changes should remain in an independent
integration branch until review and full acceptance.

| Area | Existing code boundary | Required replacement |
|---|---|---|
| Viewing key derivation | packages/protocol-core/shielded-independent-key.js, shielded-inheritance.js, frontend/src/workers/shieldedAssetSession.ts | Derive dedicated PQ viewing seed from approved independent high-entropy root, separate spending and view domains. Freeze random-root policy before any identity-derived or signature-derived receiving support. No obsolete curve fallback. |
| Encryption | packages/protocol-core/shielded-receive-encryption.js, shielded-hpke.js, shielded-receive-wasm.js | Replace both ordinary diversified DH and X25519 HPKE paths with reviewed ML-KEM-1024 HPKE profile; remove legacy codecs/backends after acceptance. Prefer native KEM where supported, one wire format across backends; do not switch suite silently. |
| Receive and Fund code | packages/protocol-core/shielded-receive-credential.js, frontend/src/shared/zk/shieldedReceiveCode.ts, shieldedKeyAuthorization.ts | Fresh version and strict canonical length; commit full PQ key, purpose, suite, counter/expiry and random diversification metadata. Preserve Fund's separate disclosed heir identity and fixed budget semantics. Keep alias/owner constraints. |
| Note and private letter codec | packages/protocol-core/shielded-note-codec.js, shielded-letters.js, shielded-inheritance.js; contracts/letters/PrivateLetterArchive.sol | Define new note and letter envelopes, max lengths and padding; bind real ciphertext to actual operation, preserve payload/owner verification. Compare gas impact of added 1568-byte KEM payload; no trial-decrypt false credit. |
| Receive proof binding | circuits/shielded/common/shielded_receive_credential_common.circom, shielded_receive_binding_common.circom, shielded_receive_credential.circom, shielded_fund_receive_credential.circom, receive presentation circuits | Freeze digest/limb representation and version; range-check all limbs, nonzero semantics and purpose separation; constrain computed owner binding. Issuer authenticates complete digest; presentation must link exact same fields to real action. No KEM execution in circuit simply to prove digest knowledge. |
| Money proof paths | circuits/shielded/shielded_fund.circom, common/shielded_funding_common.circom, common/shielded_claim_common.circom, common/shielded_private_transfer_common.circom | Update the Fund/Claim/Transfer predicates that currently consume viewKeyLo/viewKeyHi. Re-evaluate all 1/4/32/64 capacity variants, notes and memos, value conservation, nullifiers and authorization. Do not assume only two issuers change. |
| Contracts/ABI | contracts/shielded/ShieldedPoolCore.sol, ShieldedPoolFactory.sol, contracts/receive/ReceivePresentationVerifierRouter.sol, IdentityAuthorizationState.sol, contracts/adapters/Groth16VerifierAdapter.sol, linked verifier machinery | Align ABI, signal counts, ciphertext byte limits, action hashes, domains, canonical immutable verifier wiring. Keep state counter monotonic, presentation expiry enforced and user proofs bound to actual data. Build one fresh protocol generation for unpublished deployment; never change an immutable deployed verifier in place. |
| Client and restore | frontend/src/domains/inheritance/services/shieldedWalletRecovery.ts, shieldedFundingPreparation.ts, shieldedNotePreparation.ts, shieldedTransferExitPreparation.ts, shieldedClaimPreparation.ts, frontend/src/workers | Recover from backup only, not cached keys, with per-scope verified acceptance, strict errors and reorg handling. Verify actual recipient scanner throughput and QR/file transport. |
| Proof toolchain & release | scripts/lib/zkCircuitSelection.mjs, circuits/shielded-development-manifest.json, protocol-release-manifest.json, scripts/receive-proof-smoke.mjs, docs/zk-ceremony.md | Only after statements are reviewed, regenerate complete affected dev verifier/proving artifacts, LinkG16 link keys and manifest integrity; run full local check, not just compilation. Real reviewed production ceremony still separate if Groth16 is retained temporarily. Do not push regenerated R2/public assets in a research step. |

## Gate sequence

1. Finish interoperable draft derivation and reviewed encryption backend,
   including known vectors and browser support. Current research adapter passes
   selected vectors, third-party components and whole envelope still need review.
2. Freeze security goals and V2 credential/hash/owner-binding design. Evaluate
   anonymity (including known off-chain codes), key privacy under malicious input,
   high-entropy root admission, correct recovery and bounded sizes.
3. Implement the complete client encryption and codec replacement in an
   integration branch; remove old encryption paths and enforce version fail-closed.
   Use synthetic fixtures; maintain no downgrade. No externally supplied keys.
4. In the same release candidate, update proof statements/contracts, freeze ABI
   and hash parameters, regenerate all affected artifacts in one reviewed pass.
   A temporary classical-proof test deployment must be explicitly labeled as such.
5. Run full `npm run check` with pinned artifacts and Solidity scanning, real
   proofs, browser acceptance, mobile tests, fresh restore, rejected false credit,
   revocation and expiry, all money paths and reorg behavior. Independently review
   the cryptographic design and code before any permanent public ciphertext.
6. Separately design post-quantum replacement for Groth16 and LinkG16 (including
   faithfulness to current statement/re-randomization/privacy), governance and
   EVM/base-chain dependencies. Encryption-only release is not a full PQ protocol.

No schedule/date or security proof is implied by completing one gate.
