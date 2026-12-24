# Compact transparent proof decision gate (2026-12-24)

**No tested option passes both the conservative post-quantum security gate
and the two target networks' direct-verification gate.** This is a comparison
of research components, not a recommendation to deploy any of them.
Baseline: research/pq-proof-v2 a12f144. No dev or production changes.

## 1. Identical SHA3-512 relation, wider FRI folding

We retain the previous exact SHA3-512 synthetic private-preimage statement,
the 512-bit tagged leaf/node/transcript hash, Goldilocks degree-5 challenge
field, 128 queries, 16x LDE, mask configuration, exact proof-degree checks
and no grinding. Change **only** the maximum folding arity; do not reduce
query counts or hash width to fit calldata. Each full proof is serialized,
verified, and rejects changed first/last digest limbs and wrong degree.
Native proofs use the same fixed synthetic seed for each profile.

| maximum fold arity | postcard bytes | zero bytes | time (ms) | upstream UDR / LDR / conjectured bits |
| ---: | ---: | ---: | ---: | --- |
| 2 (previous) | 3,506,060 | 12,316 | 6,489 | 116 / 255 / 256 |
| 4 | 3,399,353 | 12,445 | 5,129 | 116 / 255 / 256 |
| 8 | 3,391,551 | 12,556 | 5,525 | 116 / 255 / 256 |
| 16 | 3,424,117 | 12,405 | 6,284 | 116 / 255 / 256 |

Measured on the same native test run (parallel Rust test workers).
The best reduction is about 3.3%, not the order-of-magnitude reduction
required. The reported upstream security accounting still has the limitations
in [WIDE-PARAMETERS.md](WIDE-PARAMETERS.md); it is not a concrete QROM bound.
Changing folding arity did not alter those reported integer estimates.

## 2. Hiding WHIR: evaluate a smaller transparent building block

[WHIR](https://eprint.iacr.org/2024/1586) is a promising proximity-testing
and polynomial commitment approach. The published benchmark sizes cannot
be applied directly to our full privacy proof, wide field, proof
transcript, zero-knowledge masks or target post-quantum security.

The pinned Plonky3 v0.8.0 code provides
[HidingWhirPcs](https://github.com/Plonky3/Plonky3/tree/a21e3ed42905040ad49c519e402f018381c12d0c/whir/src/pcs/zk)
for an **honest-verifier zero-knowledge multilinear opening**, not a
drop-in full univariate Keccak AIR/STARK proof. The experiment commits a
synthetic polynomial of 2^16 base-field entries, opens one independent
point, compares the public evaluation against its direct calculation,
serializes commitment plus opening, verifies and rejects an altered
claimed evaluation. Native RNG seed is fixed for public synthetic data
only; browser supplies fresh 256-bit seed via Web Crypto.
Field and hash family match previous wide-FRI experiment (Goldilocks degree
5, full SHA3-512 with distinct hash-use tags); protocol is Johnson-bound
with no PoW, fold factor 4, mask message length 3. The caller must
bind the requested public evaluation; the generic PCS verifier is not a
business-statement verifier. No SHA3 preimage or PersonRelation is proven.

| requested per-term bits | log inverse initial/mask rates | commitment+opening bytes | measured native ms | reported ideal-IOP hiding base-case RBR bits |
| ---: | --- | ---: | ---: | ---: |
| 128 | 3/3 | 572,476 | 968 | 130.33 |
| 192 | 3/3 | 858,261 | 634 | 193.35 |
| 256 | 3/3 | 1,108,067 | 642 | 227.17 |
| 128 | 5/6 | 448,884 | 2,572 | 118.35 |
| 256 | 5/6 | 878,006 | 3,516 | 120.35 |

Important: the config constructor accepts a requested 256-bit target;
the upstream report itself only gives a 227.17-bit **ideal-IOP base-case
RBR coordinate** for rate 3/3. Rate 5/6 shrinks the opening, but the
shared-challenge/list term drops the reported coordinate to 120.35 bits,
despite the requested 256. It is a certification failure, not a break,
and neither report establishes the complete compiled PCS, QROM security,
or application's zero knowledge. We therefore reject the smaller rate
5/6 profile as a security optimization. This is why a user-facing
"security bits" setting is not sufficient for DeepFamily.

All serialized outputs exceed the eSpace 300 KB theoretical raw-data cap,
even the less secure 448,884-byte opening. This is an opening proof only.
Do not use it as an apples-to-apples measurement against the full SHA3
preimage proof or infer the size of a complete WHIR STARK.

## 3. Real local browser test

Chromium 158.0.8127.0, Linux x86-64, WASM module 2,510,267 bytes.
Existing reference, Fibonacci and SHA3-512 regression checks passed.
The new compactness button instantiated a fresh module per profile and
used fresh browser CSPRNG seeds; no external proof service.

| experiment | bytes | elapsed ms | WASM buffer at return (bytes) | Ethereum data floor | eSpace min gas limit |
| --- | ---: | ---: | ---: | ---: | ---: |
| FRI full SHA3 fixture, fold arity max 8 | 3,375,547 | 8,131.3 | 381,812,736 | 134,671,030 | 337,554,700 |
| WHIR opening 128 target, rate 3/3 | 565,769 | 821.3 | 35,323,904 | 22,623,500 | 56,576,900 |
| WHIR opening 256 target, rate 3/3 | 1,108,373 | 901.9 | 36,634,624 | 44,301,050 | 110,837,300 |
| WHIR opening 256 target, rate 5/6 | 872,079 | 2,774.6 | 122,617,856 | 34,872,330 | 87,207,900 |

These are the measured synthetic postcard data costs with no ABI framing
or verifier execution. The Ethereum transaction cap is 16,777,216 per
[EIP-7825](https://eips.ethereum.org/EIPS/eip-7825), with calldata floor
defined by [EIP-7623](https://eips.ethereum.org/EIPS/eip-7623);
[Conflux eSpace](https://doc.confluxnetwork.org/docs/espace/build/evm-compatibility/)
documents 30M total eligible eSpace gas and 100 gas limit units per
calldata byte. No transaction was broadcast. Elapsed time includes local
commit/proving/serialization/verification checks but excludes asset
loading and compilation. WASM linear memory is not RSS; no real mobile
test. `cargo test --release --locked` passed all 10 native tests.

## 4. Stwo independent comparison

Pinned [Stwo v2.3.0](https://github.com/starkware-libs/stwo/tree/3e233e8fbb4cf2bedd33806960eb6980745f1b32),
nightly-2026-01-15, upstream wide Fibonacci example with 100 columns,
256 rows, Blake2s/M31/QM31, no PoW. The research patch adds exact
postcard serialization alongside the library's size estimator and tests
two settings. Both upstream tests matched by the filter passed.

| FRI queries / log blowup | postcard bytes | estimator bytes | elapsed ms |
| --- | ---: | ---: | ---: |
| 64 / 3 | 75,512 | 68,192 | 271 |
| 128 / 4 | 149,104 | 135,216 | 598 |

The measured statement is a **public synthetic non-ZK Fibonacci relation,
not SHA-512/SHA3-512 or a private witness proof**. It has narrower
trace width; the small proof size is evidence of API-level feasibility
and not an equivalent comparison. Stwo's default example uses a
4-coordinate extension of M31 (~124-bit field cardinality), Blake2s
256-bit outputs and a different proof system; multiplying the number of
queries cannot upgrade these independent security terms. We cannot
declare this high-assurance quantum safe. Neither actual Ethereum
execution gas nor local Stwo browser proof was tested this round.

Direct Solidity example [UPP's Circle STARK verifier](https://upd.io/docs/privacy/circle-stark-verifier)
self-reports ~5 KB proof bytes but ~20M gas for a 46-column withdrawal
circuit using Keccak-256, three queries, blowup factor 2 and 10 bits of
grinding. Even that execution exceeds the currently documented 16.78M
Ethereum cap; it is not an independently verified deployment or a
high-assurance comparison. The [StarkEx Merkle verifier](https://github.com/starkware-libs/starkex-contracts/blob/master/evm-verifier/solidity/contracts/MerkleVerifier.sol)
explicitly masks commitments to 160 bits for gas savings; such truncation
is not acceptable for our conservative quantum security margin. These
are useful engineering references, not production choices for DeepFamily.

## 5. Pure-hash recursion compatibility screen

Inspected [Plonky3-recursion commit 3a69ba61f713c8400b14eb3d8f0e52caa13512c7](https://github.com/Plonky3/Plonky3-recursion/tree/3a69ba61f713c8400b14eb3d8f0e52caa13512c7).
Its Cargo.toml pins P3 0.9.0-rc.2, not our 0.8.0; the built-in
Goldilocks recursive configs instantiate degree-2 extensions, with
Poseidon1/2 options, not the tested degree-5/SHA3-512 config.
The README explicitly warns against production use before audit and
notes fixed field configurations. A recursive proof over weaker
outer parameters cannot certify the stronger inner proof security.
No compatible recursion proof was generated: no point in demonstrating
a downgrade merely for a smaller number. Any future all-hash
recursion must bind the child verifier key, exact statement/public
inputs and config, and meet the target for each layer/composition.
No pairing proof recursion or central aggregation service.

[Binary proving](https://github.com/binius-zk/binius64/blob/main/ARCHITECTURE.md)
is another route to much narrower word-level constraints for SHA-512:
Binius64 itself is documented as non-ZK; its separate Iron Spartan
construction uses binary field GF(2^128). Neither has been established
as meeting our wide-field, fully private, QROM and Ethereum/eSpace
targets. P3's published binary-field example is likewise explicitly
non-ZK. Do not confuse a good bitwise execution benchmark with a
deployable zero-knowledge proof.

## Decision and next hard gate

- Do not make a production backend decision. Neither FRI folding, hiding
  WHIR opening, stock Stwo nor the available pure-hash recursion demo
  meets all the requirements. Do not reduce hash width, extension
  size, masking or query security solely for Gas or browser speed.
- The engineering bottleneck is the wide Keccak trace/openings *and*
  security of the full proof, not general-purpose lossless compression.
  Prioritize a genuinely narrow word-oriented AIR/constraint system,
  with a full SHA-512 or SHA3-512 binding, large challenge space,
  strong Merkle/transcript hash, and application-level zero knowledge.
  A narrower witness trace and hash-only proof composition may reduce
  proof size; this has not yet been achieved. Source availability,
  independent cryptographic review and proof of every constraint are
  required before deploying a custom AIR.
- If a high-assurance proof still cannot fit a single transaction,
  evaluate multi-transaction direct verification as an architectural
  decision. At a conservative 100 KB/chunk the best current raw FRI
  proof would take about 34 data chunks, even before verifier work.
  Calldata-only total gas still vastly exceeds ordinary application
  transactions. Require permissionless progress, bounded pending
  state, binding all chunks to the exact statement and commitment,
  replay/state-race and griefing protection, atomic finalization
  only after complete verification; never trust a central backend.
  A blob/KZG wrapper does not automatically give EVM access to arbitrary
  proofs or preserve the desired quantum security.
- Continue permanent ciphertext encryption migration as a separate
  research track, if desired, because that does not depend on final
  proof size. Never release a supposedly fully post-quantum protocol
  while old Groth16/LinkG16 acceptance remains.
- With current EVM restrictions and no independently justified
  128-bit quantum security proof, treat product deployment as gated.
  If no construction passes, reconsider the on-chain verification
  architecture or wait for appropriate native chain support rather than
  weakening cryptography.

## Reproduction

From research/pq-proof-v2:

```sh
cargo test --manifest-path p3-smoke/Cargo.toml --release --locked -- --nocapture
./build-wasm.sh
python3 -m http.server 8765 --bind 127.0.0.1
# Open http://127.0.0.1:8765 and click Run compactness experiments.
```

Separate Stwo upstream test (do not apply the patch to DeepFamily dev):

```sh
git clone https://github.com/starkware-libs/stwo.git /tmp/stwo-size
cd /tmp/stwo-size
git checkout 3e233e8fbb4cf2bedd33806960eb6980745f1b32
git apply /path/to/research/pq-proof-v2/stwo-size-experiment.patch
cargo +nightly-2026-01-15 test -p stwo-examples --release --locked test_wide_fib_prove_with_blake -- --nocapture
```

No external proof-service calls, real-world personal data or wallet
transactions were used in any of the experiments.
