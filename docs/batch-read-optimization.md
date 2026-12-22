# Batch read measurements

On 2026-12-21, the account gateway read 100 NFTs from offset zero in **2 cold
`eth_call` requests**, down from 301 on `ccdaefb1`. This is a 150.5× reduction
in calls. The measurements below separate that ratio from elapsed time, bytes
and node execution cost.

## Deployment

| Runtime | Reference bytes | Current bytes | Headroom under 24,576 B |
| --- | ---: | ---: | ---: |
| DeepFamily | 24,345 | 23,508 | 1,068 |
| DeepFamilyReader | 9,576 | 18,213 | 6,363 |
| DeepFamilyArchive | — | 7,421 | 17,155 |
| NFTProfileLib → FamilyLogicLib | 13,595 | 16,013 | 8,563 |

The implementation has a 23,552 B budget in [the size check](../scripts/check-contract-size.mjs).
The proxy layout has no new fields. The statically linked library handles profile reads,
mint verification, rendering and module validation. The Reader binds its sources at
construction and performs read-only calls to them. Use a fresh deployment with the
matching Archive, Reader, library, ABIs and frontend. A proxy can bind its Archive
only once. An older Archive lacks the new summary interface. The implementation
has 44 B left under the project budget.
[DeepFamilyReads](../contracts/family/DeepFamilyReads.sol) compiles
into the implementation and introduces no storage slots or extra deployed contract.
The frontend uses `getNFTProfiles`,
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
| Reference | 301 | 0 | 301 | 82,252 | 273,902 | 131,232 | 88.23 | 122.37 | 0/20 |
| Cold | 2 | 4 | 6 | 1,236 | 138,838 | 67,520 | 21.13 | 23.87 | 0/20 |
| Warm | 0 | 4 | 4 | 280 | 3,722 | 0 | 1.02 | 2.52 | 0/20 |
| Height fallback | 3 | 4 | 7 | 1,426 | 138,941 | 67,520 | 27.28 | 35.98 | 0/20 |

Each row summarizes 20 successful runs on one local Hardhat EDR chain, with no
transactions between samples. Other local test processes ran during sampling,
so the timing values include scheduling noise. The transport uses a cached network descriptor and
one HTTP POST per JSON-RPC message on loopback. Request and response sizes count
JSON bodies in bytes, including errors and block headers. ABI sizes count successful
`eth_call` return data before hex encoding. HTTP batching, network latency and
provider limits will affect real deployments. The four auxiliary requests check the
chain ID and block header at the start and end. Cold runs use an empty cache.
Warm runs reuse the same block hash. The fallback forces the first hash selector
to fail and then reads both pages at the verified height. All paths returned the
same rows. The fallback had one expected rejected RPC per run.

Summing the gas estimates for the 301 reference calls gives 14,331,740. The
two cold pages estimate 2,548,316 and 2,548,282 gas (5,096,598 total).
This measures node work. Off-chain calls incur no transaction fees. These timings
are a local baseline. The automated checks enforce call counts and result
equality without a wall-clock cutoff.

## Reader pages of 100 rows

| Query | Direct STATICCALLs | SLOADs | Reference gas | Current gas | ABI bytes before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| `listVersionEndorsements` | 2 | 405 | 995,931 | 929,599 | 16,416 → 16,160 |
| `listUserEndorsements` | 2 | 803 | 1,643,034 | 1,620,381 | 16,416 → 16,160 |
| `listVersionTokens` | 3 → 2 | 407 → 405 | 865,144 | 839,240 | 9,888 → 9,760 |
| `listChildren` | 3 → 2 | 305 → 303 | 653,800 | 594,240 | 6,624 → 6,560 |
| `listTrustedEndorsers` | 3 | 205 | 343,286 | 332,431 | 3,360 → 3,360 |
| `listPersonVersions` | 2 | 603 | 1,433,637 | 1,426,664 | 28,960 → 28,960 |
| `listVersionOptions` | 3 | 906 | — | 1,852,633 | — → 16,160 |

Each query takes one client `eth_call`. The benchmark counts direct calls at
Reader depth and storage reads across all depths. For the unspecified parent
version (zero), `listChildren` skips a version-count lookup. A nonempty mint
history proves the version exists, so `listVersionTokens` only checks the
version count when the history is empty. The other four existing pages keep their
call and storage read counts.

Every list query skips its records call for an empty page, except
`listVersionEndorsements`. The deployment tools and the frontend request an empty
page from it to confirm that the proxy supports `packedStatsPage`.

All Reader pages return one array followed by the total, `hasMore` and
`nextOffset`. The first four queries changed from parallel arrays to records.
The test encodes those records in the reference column order before comparing all
fields and cursors byte for byte. It checks actual response sizes separately
and rejects a gas increase on any of the six existing pages. The new Reader
receives the reference caller as the explicit `viewer` for pin-aware queries.

Version options previously needed both the statistics and complete version
pages. The projection returns only the version,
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

Assembling 100 NFT records from three arrays in the Reader cost 907,216 gas
in a prototype. Returning complete records from `versionTokenRecordsPage` in
DeepFamily reduced that to 839,240 gas. For user endorsements, the proxy still
returns two compact arrays. The Reader decodes them into one record per row.

## Archive summaries

The previous Reader (17,202 B) and the current Reader queried the same proxy
and Archive. At 1, 2, 5, 10, 25, 50 and 100 distinct NFTs, both used one
client `eth_call` and returned identical bytes. The current gas estimate was
lower at every sample size.

| NFTs | Records per NFT | Direct STATICCALLs before → after | Gas before → after | ABI bytes |
| ---: | --- | ---: | ---: | ---: |
| 1 | None | 2 → 2 | 44,028 → 43,768 | 448 |
| 1 | One ordinary record | 3 → 2 | 55,346 → 44,077 | 448 |
| 100 | None | 200 → 2 | 1,266,589 → 720,781 | 38,464 |
| 100 | One ordinary record | 300 → 2 | 2,425,376 → 1,864,603 | 38,464 |

For one NFT the Reader reads the Archive state, then either checks ownership
for an empty state or fetches the first reference for a populated state. Only
minting or an NFT holder can create a record. For multiple NFTs the Reader
checks the mint counter once and requests all summaries from the Archive.
These checks rely on contiguous IDs starting at one and the absence of burns.

Empty archives cannot be sealed, so the Archive checks the record count and
leaves each empty summary at its default values. For a positive count it fills
the preallocated summary and reads record zero. The schema distinguishes a mint
biography from an ordinary first record. Both count toward the total. The
Archive preserves input order and duplicate IDs.

The [regression test](../test/contract-batch-reads.test.mjs) checks two direct
calls for both one and 100 NFTs, with no payload reads via `EXTCODECOPY`. The
gas limits for empty and populated archives are 44,100 and 55,000 for one NFT,
and 750,000 and 1,880,000 for 100 NFTs.

## Targeted lineage reads

The following comparison uses the working build immediately before the Reader
refactor (23,209 B implementation and 14,953 B Reader). The same local proxy state
was used for both implementations, with 100 versions, 50 mints on the first version
and a viewer pin. Gas estimates include every client call in each row. Index paths
and block verification are separate. ABI bytes measure successful return values.

| Requested data | Client calls before → after | Gas before → after | ABI bytes before → after |
| --- | ---: | ---: | ---: |
| 100 explicit version links | 1 → 1 | 1,760,562 → 781,407 | 32,160 → 12,864 |
| Selected parent's 100 versions | 2 → 1 | 1,790,428 → 740,188 | 32,192 → 12,960 |
| One trusted account and list total | 2 → 1 | 63,398 → 44,043 | 128 → 192 |
| One endorsement and its index metadata | 2 → 1 | 56,777 → 45,654 | 128 → 96 |
| Single version detail with a pin | 1 → 1 | 58,548 → 56,188 | 384 → 384 |

The new link path reads only parent hashes and an existence bitmap in the proxy.
The Reader returns typed rows and preserves duplicates. The 100-row page includes
the total, cursor and continuation flag. With one trusted account, these fields
also explain the extra 64 B relative to the two low-level responses. For callers
already using `listTrustedEndorsers` directly, the one-account estimate decreased
from 44,135 to 44,043 gas.

The single-detail query uses the bounds check in `personVersionAt` and maps an
out-of-range index to
`InvalidVersionIndex`. It makes three calls to the proxy for a viewer and two
for the zero address.

The [contract tests](../test/contract-batch-reads.test.mjs) compare
`getVersionLinks` and `listVersionLinks` with the current proxy's full
`versionBatch` on the same data. Both must use less than half the gas and half
the return bytes for 100 versions.
The [Worker tests](../frontend/src/domains/inheritance/services/targetedInheritanceChain.test.ts)
check 201-row scans, empty buckets, duplicate references, missing records,
source mismatches and page consistency. A nonempty list of N rows needs
`ceil(N / 200)` Reader requests. An empty list takes one request. Indexed
paths are still fetched and verified for the selected records.

## Consistency checks

The [stateful test](../test/contract-family-reads-stateful.test.mjs) applies random
writes and compares every Reader query with rows from an independent model. The
[differential test](#reproduce) uses `ccdaefb1` as its reference, so it cannot detect
a mistake made in that commit. See
[family record sequences](contract-security-checks.md#family-record-sequences) for the
seeds and coverage of the stateful test.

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
This delays display of new nodes until validation. Until then the page shows the tree saved
on an earlier visit, or the progress if there is none. The
[saved tree tests](../frontend/src/domains/tree/context/useTreeGraphState.saved.test.tsx)
cover its replacement as a whole, other roots and options, failed reads and deletion.
A [separate regression test](../frontend/src/domains/tree/context/useTreeGraphState.scope.test.tsx)
clears the cache during enrichment, as a pin receipt can do during account changes.
An active tree build or story preview restarts once. Repeated invalidation surfaces a
retry, and callers using fixed cursors still discard their in-flight results.

The People and Genealogy pages first read stories at the block of the displayed tree.
A mint, pin or story receipt ends that cursor, and a node may prune the block. The
pages then continue at the latest block without rebuilding the tree. Each story belongs
to its token ID and the Archive only appends records, so the two blocks can differ. A saved
tree has no block, so its stories start at the latest one and stay when the validated tree
replaces it. The
[preview tests](../frontend/src/pages/tree/useStoryPreviews.test.tsx) cover these cases
and a receipt that arrives during the read.

Reads at the same block share requests. When a read stops before its queued request is
sent, any other read waiting for that request queues it again. The gateway tests cover
a failed read and a cache reset.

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
| Add version | 1,037,991 | 1,037,925 |
| Mint | 879,096 | 878,901 |
| Transfer | 85,755 | 85,733 |
| Endorse | 695,499 | 695,455 |
| Cancel | 199,680 | 199,680 |
| Pin | 58,904 | 58,860 |

The fixture replays the same operations, senders and timestamps from an EVM
snapshot. It compares logs and final state and fails on any write gas increase.
It also compares revert data for invalid versions, page limits, nonexistent
tokens, mismatched pins, cancellation targets and transfers. Proof stubs isolate
storage and read costs in this fixture. The full contract, ZK and browser suites
exercise real proofs separately. Development keys are recorded in the
[artifact manifest](../circuits/zk-artifacts-manifest.json). A release requires
its own verified setup.

## Earlier verification on Linux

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

Use the repository dependencies, Node 22 (latest measurements on 22.17.0), Git and tar.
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
