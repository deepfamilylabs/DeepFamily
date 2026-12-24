# Sequential word-level SHA3-512 prototype (2026-12-24)

**Research only. Substantial proof-size reduction, but still not a production
backend.** Compared with the preceding same-statement FRI experiment at
7be160a, the smallest native serialized proof decreased from 3,391,551
bytes to 873,265 bytes (74.25% smaller). It remains too large for the
documented single-transaction limits on Ethereum and Conflux eSpace.
No production code or dev branch changed.

## Exact statement and circuit structure

The fixed test statement is the same:
`SHA3-512(b"DF-PQ-SHA3-512!!" || secret[32]) == digest[64]`.
It binds the entire 512-bit digest as sixteen *canonical little-endian
32-bit words* converted from an exact 64-byte digest. No BN254/scalar
truncation. The secret is synthetic and publicly known in the exported
test. Do not enter real personal, wallet or asset data.

We changed the **arithmetization**, not the hash function. FIPS 202
Keccak-f[1600] still performs all 24 rounds. The original upstream
p3-keccak-air performs much of a round in parallel (2,633 main columns).
The new unaudited AIR executes a fixed, verifier-owned microprogram of
3,864 instructions and pads by a register-preserving copy to 4,096 rows.

- Register state: 25 Keccak lanes, five parity/row scratch lanes and one
  temporary/carry lane, each encoded as two u32 field values (62 columns).
- Two 64-bit Boolean operand decompositions (128 further columns) enforce
  XOR, AND-NOT, copies and rotated outputs. Values are strictly below the
  Goldilocks modulus; they do not use reduced 64-bit lane encodings.
- Theta computes column parities and applies D[x] to all five lanes.
  Rho/Pi follows the 24-lane triangular rotation cycle, with a carry
  saving the overwritten destination. Chi snapshots each original
  five-lane row before updating it. Iota binds the exact 24 upstream
  round constants. All non-written registers stutter on every transition.
- 226 public periodic columns encode the fixed schedule, register
  selectors, constants, and rotated bit weights; no witness chooses the
  program, memory addresses, rotations or active rounds. The verifier
  must construct the exact same schedule, and must enforce proof degree
  13 (4,096 trace rows, doubled by the hiding PCS).
- The first row fixes the 16-byte domain, suffix 0x06, final 0x80 byte,
  unused rate bytes and all capacity bytes to their canonical values.
  Only lanes 2–5 are unconstrained as private message data at the first
  boundary; those words are subsequently selected, decomposed and range
  checked. All scratch registers begin at zero. The last row binds all
  64 digest bytes. Each leg uses only current and next main trace rows.

The periodic table has 925,696 field entries in its materialized form.
This is fixed public data, not private proof columns, but it increases
prover memory and verifier evaluation costs. It must not be assumed
cheap to port into Solidity. No external audit of this AIR or the public
schedule integration has occurred.

## Validation

Pinned Plonky3 v0.8.0
[a21e3ed](https://github.com/Plonky3/Plonky3/tree/a21e3ed42905040ad49c519e402f018381c12d0c),
Rust 1.100.1, tiny-keccak 2.0.2. The standard
[FIPS 202](https://csrc.nist.gov/pubs/fips/202/final) SHA3-512 construction
has unchanged message/padding/capacity semantics.

Four new native tests passed (existing 10-test suite filtered):

1. Three separate SHA3-512 fixtures match independent tiny-keccak
   standard-hash computation and pass all AIR constraints.
2. Twelve deterministic arbitrary 1,600-bit states match all 25 final
   lanes of the independently implemented pinned Keccak-f permutation.
3. Malformed domain, SHA3 padding and capacity states are rejected even
   when the corresponding real permutation output is supplied. Altered
   transition, non-Boolean decomposition and modified private preimage
   against the original digest are also rejected.
4. Three actual hiding-FRI STARK profiles serialize and deserialize a real
   proof, accept the correct 64-byte digest, reject first- and last-byte
   mutations, and reject a shortened proof degree.

The browser also reran the earlier Rust reference, Fibonacci and wide
SHA3-512 proof regressions. This is evidence of semantic and proof
execution feasibility only, not an independent soundness/privacy proof.

## Same stronger configuration, different folding arities

We retain the previous tested wide parameters: degree-5 Goldilocks
challenge field (319 floor log2 field cardinality), full SHA3-512 tagged
Merkle/channel hash, 128 FRI queries, 16x blowup, five random codewords and
five leaf salt elements, no grinding. This configuration is **not**
selected for production or certified at 128-bit quantum security.
We vary only the maximum folding arity in the new sequential AIR.

The actual symbolic estimate is 264 constraints, degree 4, 480 batched
functions. Upstream estimates for the ideal/proven unique/list regimes
and random-words conjecture remain 116 / 255 / 256 bits at all three
folding settings, with the methodological limitations in
[WIDE-PARAMETERS.md](WIDE-PARAMETERS.md). They are neither QROM security
bits nor proof that this custom AIR provides full ZK. Do not lower or
interpret them as a concrete quantum bound.

| max fold arity | actual proof bytes | zero bytes | opening proof bytes | elapsed native ms |
| ---: | ---: | ---: | ---: | ---: |
| 2 | 1,127,136 | 2,024 | 1,109,876 | 8,521 |
| 4 | 905,458 | 1,964 | 888,198 | 8,714 |
| 8 | 873,265 | 2,030 | 856,005 | 5,706 |

Measured at fixed native test seed on cloud Linux. Timings include
proving, serialization, valid and invalid proof verification, not
boot/install. The best proof consists of 233 commitment bytes, 17,018
opened-value bytes and 856,005 opening-proof bytes (plus small metadata).
Thus roughly 98% remains in the polynomial opening proof, not fixed
header data. A narrower AIR alone does not solve query/opening costs.

## Client browser and chain screen

Chromium 158.0.8127.0 Linux x86-64 executed the compiled research WASM
locally with a fresh 32-byte WebCrypto CSPRNG seed. Test run passed:
870,389 proof bytes, 1,958 zero bytes, 8,495.5 ms, 442,040,320-byte
allocated WASM linear memory, 2,628,012-byte module. Timing is from the
exported function (not network loading, module instantiation or real
Android/iOS device time), and memory is not RSS. The browser made only
local static requests for HTML/WASM; no remote witness or proof submission.

| raw-byte encoding | Ethereum EIP-7623 data floor | eSpace 100x calldata minimum gas limit |
| --- | ---: | ---: |
| native arity 8 | 34,890,700 | 87,326,500 |
| browser arity 8 | 34,777,820 | 87,038,900 |

Ethereum's documented [transaction cap](https://eips.ethereum.org/EIPS/eip-7825)
is 16,777,216 gas and [calldata floor](https://eips.ethereum.org/EIPS/eip-7623)
is 21,000 + 10*(zeros + 4*nonzeros); [Conflux eSpace](https://doc.confluxnetwork.org/docs/espace/build/evm-compatibility/)
documents 30 million gas total in eligible blocks with a 100x byte-based
minimum gas limit. Neither measured raw proof can fit before ABI framing
and actual verifier computation. Conflux's number is a minimum gas limit,
not actual fee/gas used. No Solidity verifier was deployed or measured;
actual direct EVM compatibility, fee, and quantum-security target remain
open. Recheck rules at deployment.

## Next gate

This is progress, not the solution. The current 870 KB raw proof is
roughly 8.7 times the conservative 100 KB engineering target. Decreasing
trace width had a much larger effect than tuning folding settings, but
opening proof overhead and fixed schedule evaluation are still dominant.

- Study **byte/word-oriented fixed-program memory and lookup arguments**
  to avoid carrying every register and decomposing two 64-bit words in
  each row. A narrower table must prove every read/write is consistent
  with a committed memory state, address/time ordering and public
  initialization/finalization. Any lookup/bus/permutation composition
  needs explicit hiding, transcript binding, and independently justified
  quantum soundness. Do not accept host-only execution or unaudited
  memory consistency as proof.
- Profile/query opening formats and any all-hash recursive compression
  under the same or stronger independently justified security bounds;
  evaluate the large periodic/public schedule on an actual EVM verifier
  before choosing the construction. Do not replace full SHA3-512 with an
  unaudited algebraic hash, truncate digests, reduce the challenge field,
  remove masking, reduce queries to a weaker proof, or use Groth16/LinkG16.
- If single-transaction proof verification cannot meet both gates, compare
  permissionless multi-transaction verification (about 9 raw 100 KB chunks
  for this experiment alone). Total data cost remains high. Atomic business
  finalization only after full proof verification, proof/session binding,
  cancellation, replay and state-race resistance, bounded state and griefing
  costs are required. No centralized prover/verifier/attestation.

Reproduction (research branch only):

```sh
cargo test --manifest-path p3-smoke/Cargo.toml --release --locked narrow_keccak::tests -- --nocapture
./build-wasm.sh
python3 -m http.server 8765 --bind 127.0.0.1
# Open http://127.0.0.1:8765 and click Run narrow SHA3-512 proof.
```

Real-phone testing, full PersonRelation and privacy-pool semantics,
complete QROM security analysis, independently audited implementation,
direct chain verification and actual gas cost remain release blockers.
