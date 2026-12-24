# Byte dataflow and lookup gate (2026-12-24)

**Negative compactness result; positive consistency validation.**
The new fixed byte-SSA/LogUp AIR is 25 main columns rather than 190.
However, at the same tested wide parameters the serialized proof is
1,059,563 bytes rather than 873,265 bytes (+21.33%), and browser memory
and latency are dramatically worse. Retain the previous narrow AIR for
future comparisons; do not select the new construction for production.

## Exact statement and static dataflow

Baseline research/pq-proof-v2 ead2c42. The statement is unchanged:
SHA3-512 of the fixed 16-byte domain concatenated with 32 secret bytes
equals the complete 64-byte public digest, represented by 32 ordered
canonical little-endian u16 values. The proof uses all 24 Keccak-f rounds,
canonical FIPS 202 rate, padding and zero capacity. The benchmark
fixtures are synthetic public values, never actual secrets.

We compile the fixed Keccak program into single-assignment byte
operations instead of carrying the entire register state in each row:

- Every unique byte write has a fixed SSA (single static assignment) ID,
  equal to its row index. Secret bytes are range checked and initial
  domain/padding/capacity bytes are fixed. The standard XOR, AND-NOT,
  rotation, and round-constant operations create new constrained bytes.
  Pure copy or whole-byte rotations are compile-time aliases, not new
  prover-selected writes. Rho/Pi follows the fixed 24-lane cycle; Chi
  snapshots the original lane row. Public output checks read the final
  digest bytes by fixed IDs.
- Reads refer only to earlier uniquely assigned values; no dynamic
  addresses, timestamps, operation choice or program are supplied by
  the witness. Verifier constructs the periodic columns with IDs,
  operand-read counts, unique write usage counts, op flags, constants,
  rotation coefficients and which public output word is constrained.
  Every main-trace ID/count is constrained to this schedule.
- Both input bytes are explicitly decomposed into Boolean bits and
  reconstructed; the operation constrains the output byte. The output
  reads bind *both* bytes of each of the 32 public words. A value cannot
  be reduced to the field and interpreted as a noncanonical byte.
- One local LogUp interaction enforces the weighted multiset equality
  of each read pair (fixed ID, byte) and its unique write pair. The
  write's multiplicity is the compile-time number of reads of that
  exact SSA ID. Each read has count one; inactive read/write count
  zero. The sum must balance. This allows removing the per-row register
  file without relying on the host program to establish consistency.
- Fixed trace dimensions: 25 main columns (3 values, 3 IDs, 3 counts,
  16 bits); 60 public periodic columns; 32,768 rows, 24,677 active
  nodes including output reads, and only stuttering zero padding
  thereafter. Two read interactions and one write interaction per
  row, maximum observed write multiplicity 5; exact read/write mass
  48,893. The fixed verifier proof degree is 16 with ZK padding.

We use pinned Plonky3's [batch-STARK](https://github.com/Plonky3/Plonky3/tree/a21e3ed42905040ad49c519e402f018381c12d0c/batch-stark)
and [LogUp gadget](https://github.com/Plonky3/Plonky3/tree/a21e3ed42905040ad49c519e402f018381c12d0c/lookup)
instead of implementing a lookup challenge manually. The main
commitment is made before sampling its lookup challenges. The
verifier independently constructs the same program and common lookup
data, does not accept a prover-supplied key, and rejects wrong proof
degree or changed public digest. No production code or dev changes.

## Security conditions and validation

Same experimental cryptographic parameters as the previous narrow AIR:
Goldilocks degree-5 (319 floor-log2 field cardinality), full SHA3-512
tagged leaf/node/transcript hashes, 128 queries, 16x LDE, max fold arity
8, five salt elements / masking codewords, no grinding. **Same settings
do not mean identical end-to-end soundness**: the longer trace and
lookup contribute new error terms and privacy obligations.

Each declared read count is at most 1 and write count at most 65,536,
a conservative bound checked in the graph and constrained in the AIR.
The weighted bound (65,536+2)*32,768 = 2,147,549,184 is far below the
Goldilocks characteristic, ruling out multiplicity wrap in the stated
setting. The actual maximum 5 and mass 48,893 are tighter.

Based on the pinned [LogUp ideal fingerprint accounting](https://github.com/Plonky3/Plonky3/blob/a21e3ed42905040ad49c519e402f018381c12d0c/security/src/logup.rs)
and [Haböck 2022/1530](https://eprint.iacr.org/2022/1530), a conservative
illustrative component estimate uses 3 denominator factors per row,
tuple width 2, and post-ZK degree bits 16:
319 - 16 - log2(3) - log2(2+2) = 299.415 bits.
This only models the lookup fingerprint in the ideal uniform-challenge
model. It is not a complete proof-system soundness bound, not QROM
security, and cannot be combined by calling it 299-bit quantum security.
The entire batch, lookup/DEEP/FRI, hash transcript, composition, zero
knowledge and actual security of parameters still require independent
analysis and audit. The broader product goal remains at least 128-bit
quantum attack work, not weakened for size.

Five new native tests passed (four in main run; local AIR test separately):

1. Three independent SHA3-512 known synthetic fixtures match the
   standard tiny-keccak hash; fixed graph addresses precede consumption,
   and read/write multiplicity mass agrees.
2. Deterministic exact multiset diagnostic detects a forged read.
3. A **locally consistent malicious trace** changes one read but
   recomputes that result, all downstream SHA3 operations, and its
   claimed final digest. All ordinary AIR constraints pass, yet the
   actual batch-STARK verifier rejects the generated forged proof.
   This specifically exercises the lookup consistency, not merely
   incorrect arithmetic at a row or a changed public input.
4. Ordinary AIR check rejects malformed domain/padding/capacity with
   the corresponding computed digest, as well as mutated fixed IDs
   and multiplicities. The honest local trace passes.
5. Correct batch STARK serializes/deserializes and verifies against
   independently generated verifier program/common data; rejects first/
   last-byte digest changes and a mutated lookup permutation opening.

Existing previous research programs remain in the tree. This is an
unaudited research prototype, not a real-person or asset proof.

## Actual measured tradeoff

Native Linux, Rust 1.100.1, P3 pinned a21e3ed, postcard encoding. Fixed
native synthetic seed, no real secrets. The previous narrow AIR results
are in [NARROW-KECCAK.md](NARROW-KECCAK.md).

| metric | 190-column sequential AIR | 25-column byte-SSA AIR |
| --- | ---: | ---: |
| trace rows | 4,096 | 32,768 |
| main columns | 190 | 25 |
| public periodic columns | 226 | 60 |
| main trace cells | 778,240 | 819,200 |
| native proof bytes | 873,265 | 1,059,563 |
| native proof + verification ms | 5,706 | 38,643 |
| browser proof bytes | 870,389 | 1,046,968 |
| browser elapsed ms | 8,495.5 | 63,127.6 |
| browser allocated WASM linear memory | 442,040,320 B | 2,396,782,592 B |

The native byte-SSA proof contains 314 commitment bytes, 3,618
out-of-domain opened-value bytes, 1,055,570 PCS-opening-proof bytes
plus metadata and lookup terminal. The 25-column trace is longer,
and new lookup/permutation commitments and openings amplify the
authentication/FRI overhead. A second deterministic native run measured its exact opening-proof
subcomponents:

| Postcard-encoded component | Bytes |
| --- | ---: |
| Input commitment row values (4 query batches) | 140,168 |
| Input Merkle multiproofs | 534,971 |
| FRI sibling values (5 commit rounds) | 159,370 |
| FRI Merkle multiproofs | 218,030 |
| Hiding polynomial opened values | 2,428 |
| Final polynomial | 161 |

Authentication paths alone account for 753,001 bytes (~71.1% of
the total proof). These are already shared/deduplicated multiproofs,
not naïvely repeated full paths; truncating 512-bit digests, or merging
commit rounds without a justified transcript, is not an acceptable
shortcut. Thus reducing only arithmetic widths does not solve the
primary size bottleneck.
The proof is bigger despite a much smaller main width. Tests include
proof serialization and verification, not merely trace building.

Headless Chromium 158.0.8127.0 verified the actual built Rust/WASM module
(3,068,965 bytes) with fresh browser WebCrypto CSPRNG seed; prior
reference/Fibonacci/SHA3 smoke fixtures also passed. Only local static
assets were requested. This is a single Linux desktop-class run, not
an Android/iOS test. WASM buffer is not process RSS; 2.40 GB retained
linear memory and ~63 seconds are significant mobile blockers. Browser
timing includes local proving/verification and excludes module loading.

## Chain bound

Actual native proof had 1,636 zero bytes; Ethereum data floor
42,354,440 gas, Conflux eSpace minimum gas limit 105,956,300.
Actual browser proof had 1,575 zero bytes; Ethereum data floor
41,852,470 gas, Conflux minimum gas limit 104,696,800. These exceed
[Ethereum EIP-7825](https://eips.ethereum.org/EIPS/eip-7825) 16,777,216
gas cap and the [Conflux eSpace](https://doc.confluxnetwork.org/docs/espace/build/evm-compatibility/)
30M eligible total gas and 100-bytes-to-gas-limit rule. Ethereum
[EIP-7623](https://eips.ethereum.org/EIPS/eip-7623) floor excludes ABI
overhead/actual verifier work. eSpace minimum gas limit is not fee or
actual gas used. No on-chain transaction, no Solidity verifier and no
actual verification gas measurement.

## Decision and next gate

The previous 190-column AIR remains the smaller and faster tested
complete SHA3-512 proof. Stop treating lower main width as the only
optimization target; trace height, permutation openings, query
values, multiproof paths, commitment hashing, verifier-cost and
client memory matter together. Neither profile is a release candidate.

Next, quantify opening proof components and investigate reductions
that preserve the security/rate/masking requirements, including compact
multi-opening and verified all-hash recursion when compatible. For
an eventual directly executable EVM verifier, compare full-width
standard BLAKE2b-512 as an **internal commitment/transcript hash**
candidate only (not application SHA3-512 replacement): [EIP-152](https://eips.ethereum.org/EIPS/eip-152)
provides a BLAKE2b compression precompile on Ethereum and Conflux
documents eSpace support. [EIP-7266](https://eips.ethereum.org/EIPS/eip-7266)
proposes removing it; verify active and future fork availability before
making any dependency decision. Use standard RFC 7693 construction,
domain separation, a quantum security analysis and actual local EVM
test vectors. A faster hash could reduce computation, but does not
make a >300 KB proof fit eSpace's calldata rule.

If the raw-size gate cannot be reached without lowering cryptography,
evaluate a permissionless incremental/chunked verifier as a separate
architectural alternative. No state change until the entire proof is
verified; bind every chunk, statement, verification key, session and
public state; analyze replay, races, storage, griefing and total fees.
No trusted service, central proving backend, pairing wrapper or
security downgrade. A 873 KB proof needs nine 100 KB chunks even
before verification state overhead; cost and UX are real tradeoffs.

Reproduce from research/pq-proof-v2:

```sh
cargo test --manifest-path p3-smoke/Cargo.toml --release --locked byte_ssa::tests -- --nocapture --test-threads=1
./build-wasm.sh
python3 -m http.server 8765 --bind 127.0.0.1
# Open http://127.0.0.1:8765 and click Run byte-SSA and LogUp.
```

Do not ever use this fixture or unaudited circuit for actual keys or
private family data. All wider protocol and chain security gates in
earlier research remain open.
