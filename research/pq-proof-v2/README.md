# PQ Proof V2 feasibility (research only)

Baseline `dev` 88b72b7eb7965f26da05152afcbe50307c7dcf7e. Independent
research branch; the companion Receive V2 work remains on
`research/pq-receive-v2` (59e8180). No production contracts, Circom,
JavaScript dependencies, proving artifacts, or deployments changed.

## Fixed architecture requirements

All proving and key derivation run on the user's phone **or desktop browser**,
using Rust compiled to WebAssembly. No central prover, private witness upload,
proof-aggregation service requirement, or backend is allowed. Public blockchain
RPC access is distinct from private witness processing. The EVM contract must
verify the proof directly, or through a sound all-hash proof recursion path;
no final Groth16, pairing, or other quantum-vulnerable wrapper.

A generation is not accepted based on a library's name, successful build, or
a small synthetic proof. Require security analysis in the quantum random oracle
model or equivalently justified model, zero-knowledge of the exact statement and
recursion protocol, soundness/extraction under relevant attacks, audited hash,
field, transcript, challenge and parameter choices, and production evidence.
ML-KEM-1024 is the selected NIST Category 5 KEM; do not assign this category
to the STARK stack by association.

## Candidate comparison

| Candidate | Evidence | Remaining hard gate |
| --- | --- | --- |
| Plonky3 v0.8.0 (a21e3ed42905040ad49c519e402f018381c12d0c) | Rust FRI and hiding PCS path, documented tests and configurable field/hash | No reviewed high-security full SHA-512/SHA3-512 identity AIR or directly deployable, audited EVM verifier demonstrated here. Hiding PCS alone does not prove full zero knowledge. |
| Stwo v2.3.0 (3e233e8fbb4cf2bedd33806960eb6980745f1b32) | Circle STARK Rust and WASM SIMD path, practical verification work; native upstream smoke | Cairo/Stwo is not zero-knowledge by default. Direct Solidity verifier experiment by UPP reports about 20M gas for a small withdrawal with three queries, not a high-assurance parameter set. Can't extrapolate to DeepFamily. |
| Stone | Existing StarkWare CPU AIR and Solidity verification/fact machinery | C++ prover; actual local browser witness and ZK behavior, exact statement, proof parameters and EVM compatibility require verification. |
| RISC Zero standard EVM path | STARK inner proofs, Groth16 final receipt verifier | Excluded whenever final proof depends on Groth16; standalone receipt is not enough to establish native EVM verification. |

Sources:
- https://github.com/Plonky3/Plonky3/tree/a21e3ed42905040ad49c519e402f018381c12d0c
- https://github.com/Plonky3/Plonky3/blob/main/docs/architecture.md
- https://github.com/starkware-libs/stwo/tree/3e233e8fbb4cf2bedd33806960eb6980745f1b32
- https://github.com/starkware-libs/stwo-cairo (not ZK by default)
- https://upd.io/docs/privacy/circle-stark-verifier/ (implementer's measurements, not independent audit)
- https://github.com/starkware-libs/stone-prover
- https://github.com/risc0/risc0-ethereum
- https://github.com/anthropics/crypto-notes/blob/main/notes/000012-pq-zcash/goals.md
- https://csrc.nist.gov/projects/post-quantum-cryptography/faqs

## PersonRelation migration contract: preserve rules, not BN254 encoding

Source: `circuits/identity/person_commitment.circom`,
`circuits/lib/identity.circom`, `circuits/lib/partial_date.circom`,
`contracts/family/DeepFamily.sol:addPersonVersion`.

- Current self/father/mother inputs: prepared name field, derived secret,
  era, year, month, day, gender, identity suite. Each has a commitment
  with a common semantic meaning; role-specific presence flags on parents.
- Self and present parents require nonzero derived secret and suite,
  nonzero resulting commitment; absent parent means canonical all-zero
  witness and public zero commitment. Retain these rules; do not silently
  reinterpret an existing identity suite.
- Preserve bit ranges and partial Gregorian date policy (unknown year/month/day,
  leap years and astronomical year zero). Public caller bound to actual
  transaction sender and self suite; add explicit chain and deployment context
  to the statement if approved as a new generation. Parent versions and
  unique tuple constraints also need contract checks.
- Current proof emits 3 scalar commitments and packed caller+suite; contract
  wraps them into 32-byte person hashes. A complete 512-bit binding changes
  the ABI, identity identifier, lineage and read/cache/schema design.
  Use full 64-byte digests (or an explicitly ordered four-limb representation)
  end to end. If a compact key is used for lookup, it is an index rather than
  a security-equivalent replacement; require full commitment comparison and
  collision handling. Do not reduce back into one BN254 scalar.
- The Rust reference uses full SHA-512, a research-only fixed-width transcript
  and synthetic prepared name digest/derived secret; this is not a production
  identity suite, proof of name ownership, or proof of historical kinship.
  Identity KDF and low-entropy identity/passphrase policy must be separately
  decided. The reference code intentionally sees all witness fields. A real
  proof must enforce them privately and never expose the witness.
- Plan a SHA-512 or SHA3-512 AIR/zkVM gadget and full constraints before
  claiming a PersonRelation proof. The source tree of these versions does
  not directly demonstrate a reviewed SHA-512 PersonRelation circuit.
  Reuse tests and canonical semantics from existing dev, not Groth16 artifacts.

## Experiments / reproduction

Rust reference: `cd reference; cargo test --locked --release; cargo build --locked --target wasm32-unknown-unknown --release`.
The independent fixed digest was computed with Python hashlib; only a synthetic
self-test is exported to WASM, not a private-witness or verifier API.

Plonky3 smoke: `cd p3-smoke; cargo test --locked --release; cargo build --locked --target wasm32-unknown-unknown --release`.
The toy Fibonacci relation is not private user data; deterministic randomness
and upstream testing FRI parameters are used only to test execution. Never use
this proof or these parameters for actual assets, privacy or an EVM verifier.

Both crates are standalone, not root npm workspaces. No mainnet work permitted.

For the local browser page, run `rustup target add wasm32-unknown-unknown`,
`./build-wasm.sh`, then `python3 -m http.server 8765 --bind 127.0.0.1` from
this research directory and open http://127.0.0.1:8765. The local static
server only serves the page and WASM assets; no witness or proof is sent for
remote computation. The page has no wallet actions, credentials or secret input.

## First measured results (2026-12-24 local / Dec 23 UTC)

| Run | Result |
| --- | --- |
| Rust reference / stable rustc 1.100.1 | 3 tests passed, including an independent Python SHA-512 digest vector, canonical date/presence boundaries and exact 4-limb restoration. Native build and wasm32-unknown-unknown build passed. |
| Plonky3 v0.8.0 upstream `cargo +stable test -p p3-uni-stark --release --test fib_air` | 15 passed, 2 ignored (fixture generation), zero failures; includes hiding PCS ZK-mode smoke and public-input handling. |
| Stwo v2.3.0 upstream nightly-2026-01-15 `cargo test -p stwo-examples --release test_wide_fib_prove_with_blake` | 2 passed, 36 filtered. Synthetic transparent proof, not a zero-knowledge privacy verification. |
| Research `p3-smoke` native + WASM | 1 native test passed, wasm32 build succeeded. Valid synthetic proof accepted and same proof with changed public value rejected. |
| Full local static page in headless Chromium 158.0.8127.0 (Linux x86-64) | Reference 36,787-byte module passed (1.3 ms); P3 833,111-byte module generated and checked synthetic proof, with altered public value rejected (32.5 ms). Timing is one run of the exported function on hot browser WASM, not compile or load, mobile, full SHA-512 proof or contract gas. |

Browser runner: Playwright Core 1.60.0, pinned Chromium test binary package
158.0.1, local static requests fulfilled from the experiment directory.
No external prover, wallet or personal data was used. Reference prototype and
P3 proof are **two separate experiments**; no SHA-512 value from the reference
was proven by the toy proof. Actual PersonRelation proving, EVM verification,
soundness/ZK parameters, independent security audit, mobile device matrix,
proof size and gas are still pending.

Recommendation: Plonky3 is the initial candidate for the next **private** proof
research because its hiding PCS path executed in local WASM. Stwo remains a
candidate if an appropriate ZK construction and direct EVM path are confirmed.
Next hard gate: select/build reviewed SHA-512 or SHA3-512 proof gadget and
prove a synthetic private preimage against its complete digest, with all
public binding and negative test cases. Compare audited direct native EVM
verification and gas at the intended high-assurance parameters before
selecting the production backend.

## Second gate: complete SHA3-512 preimage statement (2026-12-24)

Use the existing pinned [Keccak AIR](https://github.com/Plonky3/Plonky3/tree/a21e3ed42905040ad49c519e402f018381c12d0c/keccak-air)
instead of implementing the whole SHA-512 compression function from scratch.
This is a candidate comparison, not a decision to change the production
identity hash. SHA3-512 is the standardized [FIPS 202](https://csrc.nist.gov/pubs/fips/202/final)
hash, distinct from Ethereum Keccak-256. Existing SHA-512 reference remains
unchanged and is not connected to this proof.

The research statement is exactly
`SHA3-512(b"DF-PQ-SHA3-512!!" || secret[32]) == digest[64]`.
The 48-byte message fits one 72-byte SHA3-512 rate block. The AIR enforces the
16-byte domain, FIPS 202 suffix 0x06, final 0x80 byte, all unused rate bytes
and the full 128-byte zero capacity; no unconstrained capacity or padding.
The upstream AIR range-checks the message limbs and checks all 24 Keccak-f
rounds. Public values are 32 **ordered little-endian u16 limbs** (all 64 bytes,
not modulo BN254 or another field). The verifier enforces the exact proof
degree, so a shortened round schedule cannot omit the digest check.

At 16 FRI queries, a 32-row trace was correctly rejected by the hiding PCS
as insufficient masking budget. We do **not** bypass that guard. The 64-row
trace repeats the fixed synthetic statement twice; each completed permutation
is constrained to the same public digest. The partial padding round
sequence does not yield a completed permutation (16 trailing rows). The
configured 64-row size is enforced outside the generic verifier; this
application check is mandatory for any future verifier port.

Independent vectors can be regenerated with:

```sh
python3 - <<'PY'
import hashlib
for secret in (bytes(range(32)), bytes([255])*32):
    print(hashlib.sha3_512(b"DF-PQ-SHA3-512!!" + secret).hexdigest())
PY
```

- Native tests: 5 passed, including the original Fibonacci smoke; second independent preimage/digest pair, accepted proof and
  postcard round-trip, all 32 changed public limbs rejected individually,
  wrong proof degree, undersized trace, modified secret, and six malformed
  input states. Malformed domain/padding/capacity states are tested **against
  their own correct permutation output**, isolating the message-format
  constraints rather than just changing the public digest.
- Browser page now also generates the SHA3-512 STARK locally in WASM and
  verifies its serialized proof. No private witness is sent anywhere. This
  fixture uses publicly known synthetic input and fixed deterministic RNG;
  it is a proof of circuit feasibility, **not evidence that actual private
  inputs can safely be used**.
- Linux headless Chromium 158.0.8127.0: 3/3 page runs passed; the SHA3-512
  module was 1,053,835 bytes, serialized proof 282,825 bytes, elapsed
  371.3 / 306.8 / 292.0 ms (median 306.8 ms). Timing includes witness trace
  generation, proving, serialization/deserialization and valid plus changed
  digest verification, not loading/compiling WASM. This is not EVM calldata
  encoding, gas measurement, mobile performance or a production benchmark.

### Security and on-chain selection remain open

The research configuration uses BabyBear with degree-4 extension, Keccak-256
commitment/transcript hash, test-only 16 queries, log blowup 3, no grinding,
fixed RNG and a hiding PCS. The full SHA3-512 **application commitment** does
not increase the security of the proof transcript, Merkle commitments or the
underlying chain. Neither the extension field, the FRI parameters, the
complete zero-knowledge guarantees, nor quantum soundness have been selected
for production. Do not infer a NIST security category from the digest length.

Before implementing the full PersonRelation AIR, compare larger challenge
fields, stronger sponge commitment/transcript choices, query counts and
mask-budget costs with an independently justified quantum-security target.
Require fresh browser CSPRNG randomness and an analysis of leakage in the
exact composed proof. The approximately 283 KB proof is already substantial
even at low test settings; evaluate proof encoding/compression (without a
pairing wrapper), direct Solidity/EVM verification and gas on both supported
networks. Postcard encoding is only a research serialization, not a contract
wire format. Keep production dev unchanged until these gates are satisfied.

## Wider-field and chain budget gate (2026-12-24)

See [WIDE-PARAMETERS.md](WIDE-PARAMETERS.md) for the SHA3-512 internal
hash / degree-5 Goldilocks parameter screen, larger local native/WASM tests
and raw-proof calldata feasibility calculations. Both tested wide raw proofs
exceed the documented Ethereum and Conflux eSpace single-transaction limits.
No configuration is accepted as production-quantum-secure. The next gate is
a substantially more compact, independently analyzed transparent proof
and a direct verifier that fits both target networks without lowering security.

## Compact proof comparison (2026-12-24)

See [COMPACT-PROOF-OPTIONS.md](COMPACT-PROOF-OPTIONS.md). Wider FRI folding
on the identical SHA3-512 relation reduced raw proof size by only ~3%.
Hiding WHIR polynomial-opening tests were smaller but still exceeded
eSpace calldata limits, and some requested security levels were not met
even by the ideal-IOP diagnostic. Stwo's narrower public Fibonacci example
gave small proof sizes but does not satisfy the same statement, privacy,
field or hash goals. The available recursion config is incompatible with
our exact wide profile and unaudited. No production backend selected.

## Sequential narrow SHA3-512 gate (2026-12-24)

See [NARROW-KECCAK.md](NARROW-KECCAK.md). The new fixed-program
190-column AIR proves the exact prior SHA3-512 fixture with all 24 rounds,
preserving the tested wider field/hash/query configuration. Native proof
873,265 bytes (74.25% smaller); local WASM proof 870,389 bytes. Both
still exceed chain limits, and actual high-assurance QROM security and
independent audit are not established. No production code changed.

## Static byte dataflow lookup gate (2026-12-24)

See [BYTE-SSA-LOOKUP.md](BYTE-SSA-LOOKUP.md). A 25-column static SSA
AIR proves the same complete SHA3-512 statement with verifier-fixed
IDs/counts and actual LogUp read/write checks; a locally consistent
forged trace is rejected by the cryptographic verifier. Despite narrower
main columns, proof size increases to 1.06 MB and browser memory to
2.40 GB. Retain the 190-column narrow AIR as the better measured
configuration. The lookup security term, complete ZK/QROM analysis
and viable direct EVM verification are still open. No dev changes.

## Direct EVM full-width Merkle authentication gate (2026-12-24)

See [EVM-MERKLE512.md](EVM-MERKLE512.md). The isolated local Solidity/EVM
prototype checks complete 512-bit BLAKE2b Merkle multiproofs through EIP-152.
Scratch memory reuse decreases measured digest-only authentication
execution gas by ~72–74%; raw-row authentication passes on individual
synthetic trees. This does not verify an actual P3 STARK or reduce
raw proof calldata, and does not replace the application SHA3-512 hash.
Production QROM security and complete EVM verification remain gated.
