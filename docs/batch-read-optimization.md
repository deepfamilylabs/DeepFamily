# Batch read measurements

On 2026-12-19, the account gateway read 100 NFTs from offset zero in **2 cold
`eth_call` requests**, down from 301 on `ccdaefb1`. This is a 150.5× reduction
in calls. The measurements below separate that ratio from elapsed time, bytes
and node execution cost.

## Deployment

| Runtime | Reference bytes | Current bytes | Headroom under 24,576 B |
| --- | ---: | ---: | ---: |
| DeepFamily | 24,345 | 23,209 | 1,367 |
| DeepFamilyReader | 9,576 | 14,953 | 9,623 |
| NFTProfileLib → FamilyLogicLib | 13,595 | 15,952 | 8,624 |

The implementation has a 23,552 B budget in [the size check](../scripts/check-contract-size.mjs).
The proxy layout has no new fields. The statically linked library handles profile reads,
mint verification, rendering and module validation. The Reader binds its sources at
construction and performs read-only calls to them. Use a fresh deployment with the
matching Reader, library, ABIs and frontend. The Reader size above includes the
subsequent addition of `getStorySummaries`. The frontend uses `getNFTProfiles`,
`listVersionTokens`, `getStorySummaries` and paginated user and trusted endorsements.
The wallet measurement below excludes the one-time deployment checks at startup.
See the [contract API](contracts.md#deepfamilyreadersol---aggregated-read-contract).

A prototype that assembled ownership and public fields in one DeepFamily loop
produced the same 33,760 B result for 50 NFTs and estimated 2,392,990 gas. It put
the implementation at 23,707 B, 155 B above budget. In the selected design the
Reader checks the balance, reads the ownership slice and requests compact public
fields for those IDs. The three calls to the proxy are constant for a nonempty page.
A separate ownership query lets the client recover IDs and versions even if one
profile fails.

## Wallet with 100 NFTs

The fixture uses the maximum 256-byte public name (85 Chinese characters and
one ASCII letter) and 128-byte nickname (32 emoji). The comparison checks every
token ID, person hash, version, name, nickname and avatar flag in enumeration order.
It excludes setup, endpoint discovery, rendering and user-initiated artwork and
biography reads. The 50-item cap was tested locally. Public RPC gas, response
size and timeout limits still need validation on the target provider before release.
The reference uses the original two concurrent request groups
after reading the balance. The current side invokes the TypeScript account gateway.

| Path | eth_call | Other RPC | HTTP | Request B | Response B | ABI B | P50 ms | P95 ms | Failed runs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Reference | 301 | 0 | 301 | 82,252 | 273,902 | 131,232 | 208.19 | 266.81 | 0/20 |
| Cold | 2 | 4 | 6 | 1,236 | 138,838 | 67,520 | 59.05 | 70.50 | 0/20 |
| Warm | 0 | 4 | 4 | 280 | 3,722 | 0 | 2.71 | 3.21 | 0/20 |
| Height fallback | 3 | 4 | 7 | 1,426 | 138,941 | 67,520 | 58.76 | 66.66 | 0/20 |

Each row summarizes 20 successful runs on one local Hardhat EDR chain, with no
transactions between samples. The transport uses a cached network descriptor and
one HTTP POST per JSON-RPC message on loopback. Request and response sizes count
JSON bodies in bytes, including errors and block headers. ABI sizes count successful
`eth_call` return data before hex encoding. HTTP batching, network latency and
provider limits will affect real deployments. The four auxiliary requests check the
chain ID and block header at the start and end. Cold runs use an empty cache.
Warm runs reuse the same block hash. The fallback forces the first hash selector
to fail and then reads both pages at the verified height. All paths returned the
same rows. The fallback had one expected rejected RPC per run.

Summing the gas estimates for the 301 reference calls gives 14,331,740. The
two cold pages estimate 2,578,130 and 2,578,096 gas (5,156,226 total).
This measures node work. Off-chain calls incur no transaction fees. These timings
are a local baseline. The automated checks enforce call counts and result
equality without a wall-clock cutoff.

## Reader pages of 100 rows

| Query | Direct STATICCALLs | SLOADs | Reference gas | Current gas | ABI bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| `listVersionEndorsements` | 2 | 405 | 995,931 | 961,856 | 16,416 |
| `listUserEndorsements` | 2 | 803 | 1,643,034 | 1,631,144 | 16,416 |
| `listVersionTokens` | 3 | 407 | 865,144 | 865,555 | 9,888 |
| `listTrustedEndorsers` | 3 | 205 | 343,286 | 343,314 | 3,360 |
| `listPersonVersions` | 2 | 603 | 1,433,637 | 1,433,004 | 28,960 |
| `listVersionOptions` | 3 | 906 | — | 1,893,360 | 16,160 |

The estimates for version NFTs and trusted endorsers increased by 411 and 28 gas
respectively. Both changes are below 0.05% of the reference estimates.
The version NFT path checks all three array lengths. The five existing queries
preserve their direct call and storage read counts.

Each query consumes one client `eth_call`. The five existing page queries produced
byte-for-byte identical results. Direct calls are counted at the Reader depth,
storage reads across all depths. Version options previously needed both the
statistics and complete version pages. The projection returns only the version,
contributor, timestamp, active count and latest mint. The first fixture has
100 versions, 100 mints on the first version, 100 recommended accounts and a
viewer pin. A second wallet endorses 100 different people with one mint each.

[FamilyReadCodec](../contracts/libraries/FamilyReadCodec.sol) checks four 64-bit
lanes before packing. Statistics use active count, latest ID, token count and pin
from the least significant lane upward. The 100-row fixed fields shrink from
12,800 to 3,200 B (12,864 to 3,264 B with ABI framing). User endorsements keep
the hash separately and pack version, active count, latest ID and endorsed ID,
reducing fixed fields from 16,000 to 6,400 B. Ownership uses the hash and a word
for token ID and version. These formats apply only between contracts.

For 100 version NFTs, packing the ID with the 192-bit lifetime count cost
950,367 gas as tuples and 890,179 as parallel columns. The reference cost
865,144. The final design keeps separate IDs, owners and lifetime counts.
Packing user endorsements as tuples also raised gas to 1,689,913. Parallel
columns avoided that regression. These prototypes were measured during selection.

## Consistency checks

The [transfer test](../test/contract-batch-reads.test.mjs) mines a transfer between
wallet pages. The original cursor retains the earlier enumeration. A fresh query
matches the authoritative getters for both owners. The
[gateway tests](../frontend/src/shared/clients/readSnapshot.test.ts) also exercise
a pruned final Archive page, bounded concurrency for bytecode reads, exact chain
integers, slow responses, rate limiting, source changes and in-flight invalidation.
The [search tests](../frontend/src/pages/SearchPage.test.tsx) cover navigation back
to the first page and replacement of a page whose label snapshot was lost.

The [tree reorganization test](../frontend/src/domains/tree/services/readTreeGraph.test.ts)
changes the block hash after the last batch. The retry repeats the recommended
source filter, traversal and node enrichment. Only the validated branch is shown.
This delays display of new nodes until validation while progress remains visible.

Version views share one derivation in
[`versionView.ts`](../frontend/src/shared/model/versionView.ts). The SDK keeps the
latest mint and viewer pin separate, then derives `displayTokenId`, mint and pin
state, endorsement targets and the default best version. Person and family
queries combine version records with statistics from the same block. Token and
node detail reads assemble the public profile, owner, archive metadata and
verified records at a verified block. Node detail merges keep previously
verified profile, owner or story fields when an optional read fails for the
same token, and token pages keep the readable sections while reporting partial
failure.

## Write comparison

| Operation | Reference gas | Current gas |
| --- | ---: | ---: |
| Add version | 1,037,991 | 1,037,969 |
| Mint | 879,074 | 878,901 |
| Transfer | 85,755 | 85,755 |
| Endorse | 695,499 | 695,499 |
| Cancel | 199,680 | 199,680 |
| Pin | 58,904 | 58,904 |

The fixture replays the same operations, senders and timestamps from an EVM
snapshot. It compares logs and final state and fails on any write gas increase.
It also compares revert data for invalid versions, page limits, nonexistent
tokens, mismatched pins, cancellation targets and transfers. Proof stubs isolate
storage and read costs in this fixture. The full contract, ZK and browser suites
exercise real proofs separately. Development keys are recorded in the
[artifact manifest](../circuits/zk-artifacts-manifest.json). A release requires
its own verified setup.

## Verification on Linux

- The production build passed the size and storage layout checks. Solhint reported
  zero errors and warnings. Slither reported zero blocking high, medium or low
  findings. All 33 high findings belonged to manifest-matched generated verifiers.
- The full contract run passed 1,314 tests before the cross-page transfer test
  was added. The Windows-only ACL test was pending on Linux. The protocol and
  chain client suites passed 223 and 98 tests respectively.
- All seven tests in `npm run check:batch-reads` passed after the transfer
  scenario was added. The run rebuilt the reference contracts and enforced the
  deployment limit. The five existing page methods matched byte for byte,
  with unchanged counts of direct calls and storage reads.
- The fast checks and frontend build passed. The default frontend run passed
  2,996 tests across 245 files. The three opt-in proof tests passed separately
  with the flags below. Browser acceptance passed all 45 checks, including real
  mint proofs, on-demand portraits and viewer pins.
- The frontend ABIs for DeepFamily, Reader and Archive match the production
  build. All 30 local proving assets match their manifest digests, and their
  Brotli copies decompress to the same bytes.
- The ZK suite passed, including all 30 receive checks. The missing mint disclosure
  assets were rebuilt using the development setup. The verifier, verification key
  and checksums match the new proving key. Keep the ignored WASM and proving key
  with this local build. They have not been published.

## Reproduce

Use the repository dependencies, Node 22 (measured on 22.24.0), Git and tar.
Run the following from the repository root.

```bash
npm run check:batch-reads
```

The command builds the production contracts, enforces size limits and runs the
batch suite with `UNLIMITED_SIZE=false`. The
[differential test](../test/helpers/batchReadBenchmark.mjs) extracts commit
`ccdaefb1ab1ccfb089115a2f5a6dd88708da3af2` from local Git history into a temporary
directory and reuses the installed dependencies. Both builds use Solidity 0.8.28,
via IR, optimizer runs 1 and Cancun. The test changes the implementation only on
its local EVM and reverts the snapshot. No deployed network is modified.

A checkout without that commit can set `BATCH_BASELINE_DIR` to a directory with
the production artifacts `DeepFamily.json`, `DeepFamilyReader.json` and
`NFTProfileLib.json` from that revision. Ordinary checks require no historical artifacts.
[Contract tests](../test/contract-batch-reads.test.mjs) reconstruct rows from
authoritative getters, test boundary values and assert bounded call traces.
Run `npm run check:fast`,
`npm run contracts:check`, `npm run frontend:check` and `npm run zk:check`.
For the production browser bundle, use
`npm run browser:check -w deepfamily-frontend` with local proving assets.

To include the three opt-in real proof tests in the frontend suite, run

```bash
SHIELDED_FUNDING_PROOF=1 SHIELDED_CLAIM_PROOF=1 npm run frontend:test
```
