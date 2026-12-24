# Full-width Merkle authentication on local EVM (2026-12-24)

**Partial verifier milestone, not a production proof verifier.**
The previous byte-SSA experiment (2f5e6d6) established that Merkle
authentication paths account for about 71% of its proof size. This round
tests the *execution* cost of authenticating full 512-bit digests on an
EVM without any elliptic-curve or pairing wrapper. Optimizing the
authentication implementation reduces gas by approximately 72–74%;
it does not remove the underlying proof bytes. No production or dev code
is modified and no contract was deployed.

## Hash choice and limits

The application SHA3-512 statement remains unchanged. For the **internal
Merkle commitment** only, evaluate not select BLAKE2b-512:

- [RFC 7693](https://www.rfc-editor.org/rfc/rfc7693) describes unkeyed
  64-byte BLAKE2b, an informational RFC (not a NIST FIPS hash standard).
  [EIP-152](https://eips.ethereum.org/EIPS/eip-152) provides the BLAKE2b
  compression F precompile at 0x09, not the complete hash. We implement
  the standard RFC initialization, 12 rounds, little-endian state and
  byte counters, 128-byte blocks, zero padding and final-block flag
  using the precompile. Tests match the RFC abc digest and OpenSSL.
- Merkle leaves are H(0x00 || row bytes); internal nodes are
  H(0x01 || left64 || right64). The full 64-byte root and sibling hashes
  are compared in two bytes32 halves. No truncation. These are
  **synthetic** Merkle-tree encodings, not the existing Plonky3 MMCS
  wire format and not a compatible substitution for old proofs.
- [Conflux eSpace EVM compatibility](https://doc.confluxnetwork.org/docs/espace/build/evm-compatibility/)
  lists EIP-152 support. [EIP-7266](https://eips.ethereum.org/EIPS/eip-7266)
  (Stagnant when checked) proposes removing that precompile. Do not
  assume perpetual availability; recheck fork status before adoption.
  We simulate removing it and both hash code paths reject rather than
  treating a successful empty-account call as a digest.
- Full 512-bit width is a candidate margin against generic quantum
  collision search; this is not a security proof, no NIST category is
  asserted, and BLAKE2's different assumptions from SHA3 require
  independent cryptographic justification before adoption. The whole
  ZK/STARK transcript and application security remain unapproved.

## Design and validation

Research-only isolated `evm-merkle/` package (lockfile checked in;
no changes to the production npm tree). Compiled Solidity 0.8.30,
optimizer via-IR runs 200, EVM bytecode target Cancun, executed using
EthereumJS EVM 10.1.0 with Osaka rules, no wallet, public RPC or chain
transaction. Runtime bytecode 4,741 bytes. Direct local execution of
runtime code gives **measured EVM execution gas**; the Ethereum
transaction cost estimate additionally accounts for intrinsic calldata
and the EIP-7623 floor. No actual chain receipt is claimed.

EVM tests:

- 18 standard hash cases (RFC abc plus empty and block-boundary lengths
  up to 1,024 bytes), tagged leaf and internal node hashes; 32 more
  optimized-node pairs match an independent OpenSSL BLAKE2b-512.
- A binary multiproof accepts only nonempty sorted unique indices in
  range, checks both halves of the root, consumes the exact sibling
  sequence, rejects missing/extra sibling hashes and wrong depth.
  Sibling paths shared by queries are deduplicated.
- Both implementations verify 128 deterministic synthetic pseudo-random
  queries; reject 9 classes of malformed authentication inputs,
  including flipping either half of the root or a leaf/sibling digest,
  missing or extra path, duplicate/out-of-range index and wrong depth.
- A row variant calculates the leaf hash of the raw row data in the EVM
  and then checks the authenticated root. Mutated row and wrong row
  byte width are rejected. A true STARK verifier must fix that width,
  actual field serialization, salt, row digest, Merkle root and
  transcript-generated indices rather than accept the prover's
  choice.
- Simulated removal of 0x09 causes rejection; no fallback to an
  empty/truncated hash or to elliptic-curve verification.

This is only Merkle authentication. It does not verify FRI polynomial
folds, degree, DEEP, quotient, lookup constraints, the public SHA3-512
statement or the zero-knowledge property of a STARK proof. The Merkle
root in these tests is independently built from a synthetic tree; a
complete verifier must link each root to the full proof transcript.

## Measured synthetic Merkle authentication

For one proof commitment tree, 128 queries and full 64-byte hashes.
Depth 17 and 20 reflect prior trace LDE sizes. The queries are fixed
deterministic samples for reproducibility, not actual proof challenges.
The optimized implementation constructs the exact same two BLAKE2b
blocks per internal node but reuses a fixed scratch area and digest
arrays, avoiding heap expansion and ABI packing per node.

| binary tree | shared sibling hashes | auth path bytes | leaf digest bytes | calldata bytes |
| --- | ---: | ---: | ---: | ---: |
| depth 17 | 1,170 | 74,880 | 8,192 | 87,460 |
| depth 20 | 1,526 | 97,664 | 8,192 | 110,244 |

| depth | baseline execution gas | optimized execution gas | reduction | estimated Ethereum total incl. calldata |
| --- | ---: | ---: | ---: | ---: |
| 17 | 9,758,928 | 2,692,156 | 72.41% | 4,060,652 |
| 20 | 13,176,550 | 3,396,210 | 74.23% | 5,129,082 |

These are measured on the final contract build; each optimized call
used the same root, proof and query list as the baseline. Local EVM
precompile accesses are warm in the benchmark; forks, transaction
access/warm rules and actual chain clients may affect execution gas.

The raw data sizes are unchanged. Binary sharing reduces sibling paths
from 139,264 and 163,840 bytes if each query carried a separate proof
to 74,880 and 97,664 bytes, respectively. Prior P3 proof already uses
shared multiproofs; this is not a second free compression factor.

Higher tree arity **counts only** for the same query sets (not executed
gas measurements or alternative proof implementations). The final top
level may have lower arity when depth is not divisible by log arity:

| depth | binary sibling bytes | 4-ary sibling bytes | 8-ary sibling bytes |
| --- | ---: | ---: | ---: |
| 17 | 74,880 | 109,824 | 167,680 |
| 20 | 97,664 | 144,128 | 219,648 |

Higher arity reduces number of internal hash calls but increases
disclosed siblings here. Binary is preferable for **calldata** at these
sparse query sets. It is not a proof of optimality for all query
distributions or the overall STARK protocol.

### Include actual-sized row payloads

One synthetic tree at each depth authenticates 128 fixed-size raw rows
via the optimized EVM implementation, not just prehashed leaves.
Row lengths model one previous main-trace row plus five 64-bit salt
elements: (190+5)*8=1,560 bytes and (25+5)*8=240 bytes.
Queried leaves contain independently generated row bytes; other
synthetic leaves retain their toy contents. This is not an actual
Plonky3 codeword, and the row framing is not the P3 wire format.

| depth / raw row bytes | total calldata bytes | execution gas | estimated Ethereum total | eSpace minimum gas limit |
| --- | ---: | ---: | ---: | ---: |
| 17 / 1,560 | 288,196 | 6,236,634 | 11,135,110 | 28,819,600 |
| 20 / 240 | 143,044 | 4,088,238 | 6,225,994 | 14,304,400 |

The first row-stage almost exhausts the Conflux eSpace theoretical
300 KB calldata limit before other protocol fields. Ethereum's
estimated total is max(21,000 + 4*zero bytes + 16*nonzero bytes +
execution, EIP-7623 floor), not gas floor plus execution. Conflux
figures are solely **minimum transaction gas limits**, obtained from
the documented byte-count rule, not fees, EVM execution on Conflux,
or live estimates. No network calls, transactions, production
deployments, or real user data were used.

## Decision and next gate

We have a feasible *single authenticated Merkle stage* with full
512-bit hashes in a real local EVM interpreter, without Groth16.
The tested optimized row stage fits documented caps individually;
it does not establish that multiple STARK commitments, full FRI and
AIR verification fit one transaction. The original complete wide
proof is still 873 KB (byte-SSA 1.06 MB); changing the hash primitive
without changing digest length will not solve the calldata bottleneck.

1. Bind a candidate full-width commitment implementation to an actual
   Plonky3 proof configuration, parse its real query multiproofs and
   field rows, and cross-check Rust and Solidity. The study here does
   not prove such interoperability.
2. Measure each actual verifier stage, not just hashing. If the
   full verifier remains too large, investigate permissionless
   staged verification: fixed proof/session commitment and public
   statement, immutable transcript/challenges, verified per-tree
   openings and FRI consistency, bounded state and griefing protection,
   and **no** business state transition or private transfer until the
   complete proof is valid. Require anyone to be able to continue
   chunks; no trusted coordinator or server. Estimate total gas,
   not just per-transaction caps. The stage may be feasible yet
   economically impractical for routine users.
3. Do not substitute a 256-bit or truncated Merkle root, lower query
   security or reintroduce a pairing proof wrapper. Retain the exact
   application SHA3-512 binding through all stages. Choose internal
   hash only after precompile longevity, cross-network measurements,
   concrete QROM/zero-knowledge analysis and independent review.
4. Also continue evaluating more compact proof protocols with a
   defensible security analysis. No tested complete backend has met
   all security, mobile, proof-size and verification gates.

Reproduce on local Node 24:

```sh
cd research/pq-proof-v2/evm-merkle
npm ci --ignore-scripts
npm test
```

This is a public synthetic authentication benchmark only. No new
production cryptographic claims or on-chain functionality.
