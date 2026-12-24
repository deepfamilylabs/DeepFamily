# Wide-parameter / on-chain gate (research only, 2026-12-24)

**Outcome: do not select the current wide FRI construction for production.
Both measured raw proof encodings exceed the single-transaction data limits
before any proof verifier computation. Neither profile establishes concrete
128-bit quantum security.** Do not relax the security target to solve this.

This extends commit 6c08a54 on research/pq-proof-v2, not dev. No production
contracts, JS dependencies, identity suites or proof manifests changed.

## Target and security accounting

The product gate is at least 128-bit quantum attack work, with margin and
explicit bounds on false acceptance, privacy leakage, multi-target effects
and lifetime. To make the bound meaningful, define the verification statement,
adversary's query budget, cumulative proof attempts, and acceptable success
probability. For illustration, a quantum oracle-query budget of 2^128 with
failure probability at most 2^-32 is stricter than merely calling a scheme
"128-bit secure". It is not yet a final deployment security definition.

The experiments use Goldilocks degree-5 extension (upstream X^5-3;
floor(log2(p^5)) = 319), full SHA3-512 for leaf, node and transcript hashing
(each tagged distinctly), five random field elements per leaf salt and five
randomizing codewords. The existing SHA3-512 AIR is used unchanged in
semantics, repeating the same public synthetic mapping to meet upstream
hiding-mask budgets. Each full 24-round permutation is constrained and
the verifier binds the exact trace size. Browser entropy comes from
Web Crypto getRandomValues (256 random seed bits). Rust unit-test seeds are
fixed solely for reproducibility. No actual person, wallet or witness is used.

**Do not interpret the following upstream estimates as quantum-security bits.**
The pinned p3-security adapter computes proven unique/list decoding and
conjectured random-words estimates using different decoding bounds, AIR
composition, batched openings and a classical collision-resistance input.
We pass actual AIR width, symbolic constraints, 2 rotations, 5 masking columns,
exact trace size and no grinding. The simulated batch count is 5,366.

| log2 blowup | queries | trace rows | unique (bits) | list (bits) | conjectured (bits) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | 16 | 64 | 13 | 23 | 47 |
| 3 | 64 | 256 | 53 | 95 | 190 |
| 3 | 128 | 512 | 106 | 191 | 256 |
| 3 | 256 | 1024 | 212 | 256 | 256 |
| 3 | 512 | 2048 | 256 | 256 | 256 |
| 4 | 16 | 64 | 14 | 31 | 63 |
| 4 | 64 | 256 | 58 | 127 | 254 |
| 4 | 128 | 512 | 116 | 255 | 256 |
| 4 | 256 | 1024 | 233 | 256 | 256 |
| 4 | 512 | 2048 | 256 | 256 | 256 |
| 5 | 16 | 64 | 15 | 39 | 79 |
| 5 | 64 | 256 | 61 | 159 | 256 |
| 5 | 128 | 512 | 122 | 256 | 256 |
| 5 | 256 | 1024 | 244 | 256 | 256 |
| 5 | 512 | 2048 | 256 | 256 | 256 |

Only the 64-query / log-blowup-3 and 128-query / log-blowup-4 profiles were
actually proven. The other rows are symbolic parameter screens, not runs.
The estimated 256-bit cap is a classical collision term supplied to the
estimator, **not** a 256-bit quantum-security claim. A 512-bit application
or transcript hash is insufficient on its own. For an ideal random hash,
generic quantum collision search has query scaling about 2^(n/3), which
motivates rejecting a 256-bit output as the sole collision security margin
for our conservative target (this is a model, not a break of deployed STARKs).

For an illustrative FRI-only QROM screen, [Fiat-Shamir Security of FRI and
Related SNARKs, Theorem 1.1/3.15/4.1 and Appendix A](https://eprint.iacr.org/2023/1071)
relates the classical random-oracle error to Q times the round-by-round
error plus an oracle collision term proportional to Q^2 / 2^kappa, with
an additional factor of order Q in the quantum result. Thus at Q=2^128,
asymptotically the first term needs an RBR error well below 2^-288 to target
2^-32 after the quadratic loss; hash width 512 leaves more margin for the
cubic oracle term than 256. This is only a screening illustration, not
a soundness calculation for this exact batched STARK, and does not settle
constants, DEEP/AIR errors, knowledge extraction, transcript binding,
quantum multi-target analysis or full zero knowledge. Do not plug the
table's composite bit scores into that theorem or just halve them.
A qualified independent cryptographer must derive an appropriate bound
for the exact protocol, including any recursive layers and implementation.

## Executed feasibility experiments

Rust 1.100.1, Plonky3 pinned v0.8.0/a21e3ed42905040ad49c519e402f018381c12d0c,
tiny-keccak 2.0.2. Eight native tests passed, including existing low-parameter
regressions, a SHA3-512 independent Python hashlib vector, leaf/node
tag separation, new parameter screen, two stronger proofs with canonical
serialization, both first/last digest limb mutations and degree rejection.

Native deterministic synthetic fixtures:

| profile | proof bytes | zero bytes | elapsed incl. verification | opening proof bytes | gzip -9 bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 64 queries, 8x LDE | 1,813,211 | 6,618 | 1,467 ms | 1,600,517 | 1,800,215 |
| 128 queries, 16x LDE | 3,506,060 | 12,316 | 5,312 ms | 3,293,362 | 3,469,827 |

Both opened-values vectors took 212,458 bytes. Most bytes are opening
proofs, not metadata. Conventional lossless compression recovered only
0.72% / 1.03% of proof size. No proof is permanently checked into Git.

Chromium 158.0.8127.0 Linux x86-64, compiled Rust/WASM page, CSPRNG seed,
no external requests beyond local static assets. One measured run:

| profile | bytes | elapsed incl. verification | WASM memory buffer at return |
| --- | ---: | ---: | ---: |
| 64 queries, 8x LDE | 1,815,433 | 2,430.1 ms | 106,233,856 bytes |
| 128 queries, 16x LDE | 3,497,303 | 7,977 ms | 452,067,328 bytes |

Reported WASM memory is the allocated linear-memory buffer at return,
not process RSS, not a lower-end device or real Android/iOS measurement.
Timing excludes asset loading and module compilation. Proof size varies
slightly with independent entropy and serialization. A second independent browser run also passed (1,820,422 / 3,497,530 bytes; 2,370.7 / 7,290.1 ms; same memory buffer sizes). No server proving
was used. A true phone device matrix is still required.

Reproduce: from research/pq-proof-v2, with Rust stable and wasm target:

```sh
mkdir -p /tmp/df-pq-wide-fixtures
DF_PQ_EXPORT_FIXTURES_DIR=/tmp/df-pq-wide-fixtures \
  cargo test --manifest-path p3-smoke/Cargo.toml --release --locked -- --nocapture
python3 calldata-budget.py /tmp/df-pq-wide-fixtures/*.postcard
./build-wasm.sh
python3 -m http.server 8765 --bind 127.0.0.1
# In browser http://127.0.0.1:8765 click Run wider-field parameter tests.
```

The opt-in native environment variable exports public synthetic fixtures
to the named existing directory only. It does not export actual secrets.

## Gas gate: raw encoding cannot fit

On Ethereum, [EIP-7623](https://eips.ethereum.org/EIPS/eip-7623) applies
a calldata cost floor: 21,000 + 10*(zero bytes + 4*nonzero bytes).
[EIP-7825](https://eips.ethereum.org/EIPS/eip-7825) defines the transaction
cap 16,777,216 gas. On [Conflux eSpace](https://doc.confluxnetwork.org/docs/espace/build/evm-compatibility/)
the documented maximum total eSpace gas limit in eligible blocks is
30 million; CIP-130 requires a transaction gas limit at least 100 times
the calldata byte count. This is a *minimum gas limit*, not actual gas used.
Recheck active rules, caps and RPC/txpool restrictions before any deployment.

Actual native fixture bytes (no ABI framing, sender data or public inputs):

| profile | Ethereum data floor | eSpace minimum gas limit |
| --- | ---: | ---: |
| 64 queries | 72,350,900 | 181,321,100 |
| 128 queries | 139,893,920 | 350,606,000 |

Both exceed the documented limits. Even arbitrarily assuming zero bytes
throughout, the 64-query raw encoding needs over 18 million Ethereum gas
by the EIP-7623 floor. The eSpace documented size-based requirement gives
an absolute raw-data upper bound of 300,000 bytes at 30M gas; actual proof
budget must leave room for ABI and other inputs. A conservative proof-only
design target of <=100 KB leaves margin, but does not guarantee executable
verification or acceptable cost. No Solidity verifier or real transaction
was deployed, and no actual verifier execution gas is claimed. Calldata
alone disproves feasibility of these *raw encodings*, not all possible
STARK constructions or compressed representations. Gzip is only an
off-chain size comparison, not an EVM decompression proposal.

## Next selection gates (without reducing security)

1. **Narrower trace / more compact all-hash proof.** In this AIR the query
   and evaluation openings dominate; splitting work into narrower rows,
   batched openings, different FRI folding schedules or alternative
   transparent polynomial opening schemes may change size. Require exact
   public statement binding and analyzed ZK/soundness. Do not invent new
   cryptographic primitives where established implementations exist.
2. **Hash-only recursion.** Plonky3's
   [recursion project](https://github.com/Plonky3/Plonky3-recursion)
   demonstrates recursive FRI/WHIR examples with Poseidon1/Poseidon2 and
   multiple fields; the examples are not evidence for our 512-bit
   tagged hash, degree-5 Goldilocks, or quantum bound. A final verifier
   circuit must check all child inputs/configuration and preserve soundness
   and privacy. Require a compatible pinned release and direct EVM check.
3. **Compare Stwo / Stone as alternatives.** [Stwo](https://github.com/starkware-libs/stwo)
   has a Circle STARK prover/verifier and references on-chain use;
   [Stwo Cairo](https://github.com/starkware-libs/stwo-cairo) documents
   several hash/channel choices and default settings aimed at much lower
   conjectured security. [Stone](https://github.com/starkware-libs/stone-prover)
   and [StarkEx verifier](https://github.com/starkware-libs/starkex-contracts/tree/master/evm-verifier)
   provide a direct EVM path to study, but not proof of our exact target,
   browser compatibility or proposed high-security parameters. Compare
   at the same quantum security, privacy and local proving requirements.
4. If necessary, research multi-transaction verification as a last resort.
   Untrusted chunks must bind to one complete proof and public statement,
   and no transfer/state update may finalize before immutable checked
   completion; replay, state races, griefing, storage and total execution
   costs become additional risks. No trusted relay, oracle, centralized
   aggregator, pairing wrapper, Groth16 or LinkG16 downgrade.
5. Re-evaluate the direct EVM route on the exact selected proof format
   with negative tests, realistic public inputs, chain-specific estimateGas
   and real phone/browser measurements. Do not begin production
   PersonRelation or shielded-pool migration until the security and
   verification gates pass.

Sources also used:
- https://github.com/Plonky3/Plonky3/blob/a21e3ed42905040ad49c519e402f018381c12d0c/uni-stark/src/security.rs
- https://github.com/Plonky3/Plonky3/blob/a21e3ed42905040ad49c519e402f018381c12d0c/goldilocks/src/extension.rs
- https://github.com/Plonky3/Plonky3/blob/main/docs/architecture.md
- https://eprint.iacr.org/2024/513
- https://csrc.nist.gov/pubs/fips/202/final
- https://ethereum.org/roadmap/fusaka/
