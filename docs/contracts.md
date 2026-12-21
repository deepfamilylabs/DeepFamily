# Smart Contracts Reference

## DeepFamily.sol - Core Protocol Contract

**Location**: `contracts/family/DeepFamily.sol`
**Description**: Main family tree protocol implementing multi-version person management, ZK-proof verification, community endorsement, NFT minting, and the canonical Archive binding.
**Upgradeability**: Deployed behind a UUPS (ERC-1967) proxy. State is wired via `initialize(...)` rather than a constructor; upgrades are gated by `_authorizeUpgrade` (`onlyOwner`, intended owner = `TimelockController`). See [Upgradeability & Governance (UUPS)](#upgradeability--governance-uups).

### Critical Constants

| Constant               | Value | Purpose and impact                                        |
| ---------------------- | ----- | --------------------------------------------------------- |
| `PROTOCOL_FEE_BPS_MAX` | 2000  | Maximum protocol endorsement fee (20%)                    |
| `FEE_BPS_DENOMINATOR`  | 10000 | Basis-point denominator                                   |

### Core Data Structures

#### NFTTypes.DisclosedIdentity

```solidity
struct DisclosedIdentity {
  string fullName;
  uint8 gender;
  bool isBirthBC;
  uint16 birthYear;
  uint8 birthMonth;
  uint8 birthDay;
}
```

Only the selected fields enter this public tuple. A cleared bit requires an empty string,
zero or false. A set bit with a numeric value of zero denotes a disclosed unknown value.

`identityCommitment` is the contract-facing identity anchor. It is derived off-chain from:

- canonicalized full name
- `derivedSecretField`
- packed birth / gender fields
- the role's atomic nonzero `identitySuiteId`, committed as
  `Poseidon4(1000, identitySuiteId, 0, 0)`

The packed field uses non-overlapping bit ranges: `birthYear[25..40]`,
`birthMonth[17..24]`, `birthDay[9..16]`, `gender[1..8]`, and `isBirthBC[0]`.

#### PersonVersion

```solidity
struct PersonVersion {
  bytes32 personHash; // keccak256(bytes32(identityCommitment))
  bytes32 fatherHash; // Father's person hash
  bytes32 motherHash; // Mother's person hash
  uint64 versionIndex; // One-based version number
  uint64 fatherVersionIndex; // Zero when unspecified
  uint64 motherVersionIndex; // Zero when unspecified
  uint64 endorsementCount; // Active endorsements for this version
  address addedBy; // Contributor address (packed with timestamp)
  uint96 timestamp; // Addition timestamp (packed with addedBy)
}
```

Each version stores the parent references, active endorsement count, contributor and registration time.
Function arguments and event fields for version numbers use `uint256`.
The lineage index stores the identity suite for the registered version.

#### Proof Transport and Public Signals

```solidity
enum ProofPurpose {
  PersonRelation,
  MintDisclosure
}

struct ProofEnvelope {
  uint32 circuitId;
  uint8 proofEncodingId;
  bytes proofData;
}

struct PersonProofPublicSignals {
  uint256 identityCommitment;
  uint256 fatherIdentityCommitment;
  uint256 motherIdentityCommitment;
  uint256 submitterAndSelfSuiteId;
}

struct MintCommitments {
  uint256 identityCommitment;
  uint256 suiteCommitment;
}
```

`ProofEnvelope` has exactly the three fields shown above. The entrypoint fixes the purpose,
`circuitId` chooses one exact permanent verifier route under that purpose, and `proofEncodingId`
only describes the bytes encoding understood by the adapter.

#### NFT profiles

```solidity
struct MintProfile {
  string nickname;
  uint256 disclosureMask;
  DisclosedIdentity identity;
  NFTSupplement supplement;
}

struct NFTSupplement {
  string birthPlace;
  bool isDeathBC;
  uint16 deathYear;
  uint8 deathMonth;
  uint8 deathDay;
  string deathPlace;
}
```

The [stored NFTProfile](../contracts/family/NFTTypes.sol) adds an
`IDeepFamilyArchive.BlobRef avatar` to these fields. An empty reference means the token has no portrait.
Each token keeps its own immutable snapshot.

#### Story Archive Structures

`IDeepFamilyArchive` declares `BlobRef`, `StoryRecordRef` and `StoryState`. The immutable Archive owns Story records and their state. DeepFamily holds one `archive` binding. The structures, commitments and bytecode layout are defined in the [Archive interface](../contracts/interfaces/IDeepFamilyArchive.sol) and [shared Archive codec](../packages/protocol-core/archive.js).

### Core Hash Computation

The active system derives person hashes as follows:

1. Off-chain code computes `identityCommitment`
2. The contract derives `personHash` as `keccak256(bytes32(identityCommitment))`
3. Parent references are validated against wrapped parent commitments

The [mint proof](zk-proofs.md) binds the disclosed subset of the original identity, the
ten-bit mask, age cutoff and mint context. The context includes chain ID, proxy address,
version, profile hash, avatar hash and biography payload hash.

### Core Functions

#### ZK-Proof Person Addition

```solidity
function addPersonVersion(
    ProofEnvelope calldata proof,
    PersonProofPublicSignals calldata publicSignals,
    uint256 fatherVersionIndex,
    uint256 motherVersionIndex
) external
```

The entrypoint checks the caller in the low 160 bits of `submitterAndSelfSuiteId`, reads the nonzero
suite from the next 32 bits, and rejects higher bits. The selected PersonRelation verifier checks the four public signals. Each nonzero identity commitment is wrapped in a person hash.

The contract validates both parent references, rejects an existing relationship hash, assigns a
one-based version, and indexes the commitments and suite in the same transaction.

```solidity
keccak256(abi.encode(VERSION_HASH_DOMAIN, personHash, fatherHash, fatherVersionIndex, motherHash, motherVersionIndex))
```

**Mining Reward Semantics**:

- Each `personHash` can receive at most one mining reward, on its first version whose proof-derived father and mother identity commitments are both non-zero.
- A person may be added without parents and claim the one-time reward later when a complete-parent version is submitted.
- Parent records do not need to exist on-chain. Both parent version indices may remain `0` (“unspecified”).
- Later versions do not mint another reward for that person.

#### Community Endorsement

```solidity
function endorseVersion(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 tokenId,
    uint256 expectedFee
) external

function cancelEndorsement(
    bytes32 personHash,
    uint256 expectedVersionIndex,
    uint256 expectedTokenId
) external
```

**Endorsement Mechanics**:

- Every call to `endorseVersion` must include the fee the signer accepted, including zero. If `recentReward` differs from `expectedFee` at execution, the call reverts with `EndorsementFeeChanged` before changing state or collecting DEEP. The receipt event supplies the selected token and actual settlement.
- `recentReward` starts at `0` and tracks the latest reward returned by `mint`, including zero-reward calls.
- `tokenId = 0` directs the recipient share to the version's `addedBy`. A nonzero `tokenId` must belong to the target version and directs that share to its owner at execution. The default protocol share is 5%, capped at 20%. It goes to the contract owner, or is burned after ownership is renounced.
- Each account endorses one version per person. Switching updates both versions' active counts and the account's selected NFT. Changing the choice on the same version requires cancelling and endorsing again at the current fee.
- Cancellation checks the signed version and token ID at execution. A stale request reverts with `EndorsementTargetChanged` if the account now endorses another target. The contributor choice uses token ID zero.
- Each successful endorsement that selects an NFT increments its cumulative endorsement count. The total includes zero-fee endorsements, repeat endorsements and endorsements from the NFT holder. Cancelling clears the active choice and retains the cumulative total.
- Every endorsement, switch, and cancellation, and every trusted-endorser (recommended source)
  addition or removal, is mirrored into `DeepFamilyLineageIndex` in the same transaction. Each such
  write recomputes the corresponding Merkle path.

Only the version contributor (`addedBy`) can add or remove its recommended sources. Each budget
continues to use the parent version selected at funding. If its last qualifying recommendation or
endorsement is removed, the latest checkpoint cannot prove eligibility for that heir until another
qualifying source and endorsement exist. Previously valid checkpoints follow their normal retirement
window.

#### NFT Minting with Disclosure Proof

```solidity
function mintPersonVersionNFT(
    ProofEnvelope calldata proof,
    MintCommitments calldata commitments,
    uint256 versionIndex,
    uint32 birthCutoff,
    NFTTypes.MintProfile calldata profile,
    bytes calldata avatar,
    bytes calldata storyPayload,
    bytes32 expectedStoryPayloadHash
) external nonReentrant
```

The caller must endorse this version of the person derived from the proven identity
commitment. The client reads the registered suite from
`DeepFamilyLineageIndex.versionParents(personHash, versionIndex)`. The verifier checks
knowledge of the identity inputs, the disclosed registration fields and the submitting
wallet. The caller supplies only the identity and suite commitments alongside the proof
and mint parameters. The linked `FamilyLogicLib` validates the profile and reconstructs
the disclosure parameters, name field, packed birth and gender values, and context.
The library includes `msg.sender` and verifies [all seven signals](zk-proofs.md#seven-public-signals)
before writing the profile or deploying avatar storage. The archive checks the biography
payload digest before the receiver callback. The private birth date is checked even with
all fields hidden. The latest permitted
cutoff is the block's UTC date less 18 years as YYYYMMDD. BCE and unknown years are exempt.

The same wallet may submit the same proof again for the same version and unchanged
content while it still endorses that version. Each successful transaction creates
a new token ID. Minting another NFT leaves previously prepared proofs valid.

Dates follow the proleptic Gregorian calendar, with 1 BCE treated as astronomical year 0.
An unknown year permits February 29. February 30 and April 31 are always invalid.
A hidden birth component remains part of the private calendar check. For a self-reported
death date, only the disclosed components are available to the contract.

| Bit | Value | Field | Source |
| ---: | ---: | --- | --- |
| 0 | 1 | Full name | Registration |
| 1 | 2 | Gender | Registration |
| 2 | 4 | Birth year and era | Registration |
| 3 | 8 | Birth month | Registration |
| 4 | 16 | Birth day | Registration |
| 5 | 32 | Birthplace | Minter |
| 6 | 64 | Death year and era | Minter |
| 7 | 128 | Death month | Minter |
| 8 | 256 | Death day | Minter |
| 9 | 512 | Place of death | Minter |

Each mint starts with mask zero. The client constructs the public tuple before any
simulation or submission. The first five bits accumulate in
`cumulativeDisclosureMaskByPerson(personHash)` across versions as a reminder. A new
mint never removes a previous disclosure. Earlier values are never merged into this NFT.
Nickname, avatar, supplemental facts and biography are public, self-reported content
when supplied. Binding them to the proof prevents substitution. It gives no independent
assurance of their real-world accuracy.

A nickname can be shared by many tokens and takes up to 128 UTF-8 bytes. The name and
each place allow 256 bytes. A custom portrait is a 256 × 256 JPEG up to 16 KiB stored in
one `ArchiveData` segment. The JPEG fills the SVG with no text overlay. Without a portrait,
minting creates no avatar segment and `tokenURI(tokenId)` omits the `image` field.

`tokenURI(tokenId)` builds a Base64 JSON data URI on demand. The collection keeps
`name() = DeepFamily` and `symbol() = Family`. An NFT's `name` uses the full name
disclosed on that NFT, its nickname, or `#<id>`, in that order. With no public fields,
nickname, biography or portrait, token 1 returns only `{"name":"#1"}` after decoding.

The optional `description` contains the opening of the public mint biography. The title
stays in the archive. Later stories and sealing leave the NFT description unchanged.
Old biographies without a description flag remain readable in the archive and
produce no description.

`attributes` includes each selected field and any supplied nickname. When both
names are public, `Full Name` comes first, followed by `Nickname`. The array is omitted when empty.
Gender codes 0–3 render as `Unknown`, `Male`, `Female` and `Other`. Higher codes render
as `Custom (n)`. Birth and death dates group known year-month-day or year-month
components into a date string, with a ` BC` suffix when applicable. A known month
and day alone use a separate month-and-day trait. Non-contiguous components and
dates with explicit unknowns keep their individual labels. A selected zero is
`Unknown` and an undisclosed component is omitted.

Deployment links [`FamilyLogicLib`](../contracts/family/FamilyLogicLib.sol) into the implementation.
The library reads this token's profile, portrait and biography excerpt. It checks the
portrait's segment count, size and Keccak-256 hash before passing the JPEG bytes to
[`NFTMetadataRenderer`](../contracts/family/NFTMetadataRenderer.sol). Its pure functions
build the SVG and JSON directly. The chain stores the original JPEG once per uploaded
portrait and generates the SVG on demand. If the portrait fails its integrity check,
`tokenURI` reverts with `InvalidAvatarData` and `getNFTProfile` remains readable.

Neither the token holder nor the protocol owner can switch artwork through a setting.
Changing rendering rules requires a [UUPS implementation upgrade](#upgradeability--governance-uups),
which can affect previously minted tokens.

The public Story is initialized before the ERC-721 receiver callback. Empty payloads
create no biography entry. Story appends and sealing are independent of the profile.
Each mint receives its own token ID in the receipt. Version views default to the latest one.

The Hardhat `mint-nft` task accepts `--mask` (default 0), `--nickname`, and `--avatar`
for a prepared JPEG file. For example, `--mask 6` selects gender and birth year only.
Use synthetic credentials for command-line demos because arguments can enter shell history.

#### Personal display preferences

`setPinnedTokenId(personHash, versionIndex, tokenId)` records a public preference for
`msg.sender`. A nonzero token must have been minted for that exact person and version.
Anyone can pin it, including a viewer who has never endorsed the version. A pin survives
later mints, transfers, and changes to endorsements. Pass zero to follow the latest mint again.
Each successful write emits `PinnedTokenChanged(personHash, versionIndex, account, tokenId)`.
The first three event fields are indexed.

New accounts start with zero pins.

#### Version, endorsement and NFT queries

| DeepFamily call | Result |
| --- | --- |
| `deepFamilyToken()` | The token contract used for rewards and endorsement fees. |
| `personVersionAt(personHash, arrayIndex)` | The full `PersonVersion` at a zero-based array index. Its `versionIndex` is one-based. |
| `endorsementOf(personHash, endorser)` | The active `(versionIndex, tokenId)`. A zero version means no endorsement. A nonzero version with token ID zero selects the contributor. |
| `cumulativeDisclosureMaskByPerson(personHash)` | Previously disclosed registration fields, bits 0 through 4. |
| `tokenRecord(tokenId)` | The NFT's `(personHash, versionIndex, cumulativeEndorsementCount)`. An unknown ID returns zero for all three fields. |
| `versionTokenSummary(personHash, versionIndex)` | The latest minted NFT and the number of NFTs as `(latestTokenId, tokenCount)`. Both are zero before the first mint. |
| `pinnedTokenIdOf(personHash, versionIndex, account)` | The wallet’s pinned NFT, or zero to follow the latest mint. |

Use the active target from `endorsementOf` when cancelling. Minting a newer NFT leaves an existing
endorsement's selected token unchanged.

#### Atomic Story Archive

NFT owners append or seal records using the expected index or count and head. The Archive splits
large payloads into 16 KiB bytecode segments and writes manifest pages atomically.

The [Archive contract](../contracts/family/DeepFamilyArchive.sol) defines the API, events and authorization; the [shared Story codec](../packages/protocol-core/story.js) defines the DFS1 text encoding. Contract and interface names have no version suffix. `archiveKind()` identifies the supported protocol, while payload formats and compression codecs carry their own version identifiers.

A **story record** is one logical entry with a schema, author, timestamp and payload reference.
Each payload may occupy multiple physical **segments**, indexed by manifest **pages**.
The canonical story JSON uses `schema: "deepfamily/story-record@1.0"`, `title`, `content`,
`recordType` and `attachmentURI`, in that order. `attachmentURI` is an optional string for an
external attachment location, such as `ipfs://...` or `https://...`; the attachment bytes are not
stored in this field. `title` is a required string in the payload and
may be empty. Titles preserve exact Unicode, whitespace and normalization; a blank title displays
the record classification in the UI. Title bytes participate in the payload hash and ordered
record history, so an archived title is immutable. Type `0` identifies the mint biography; ordinary records use
types `1` through `255`. The outer envelope schema is `deepfamily/story-envelope@1.0`, with the
separate `deepfamily/story-biography-envelope@1.0` schema for the mint biography.
`payloadHash` commits to the encoded payload, `recordHash` also binds the record's context and
metadata, and `recordsHead` commits to the ordered record history.

New mint biographies set bit 0 of the DFSE v1 flags byte at offset 7. After the
48-byte header, they store a two-byte big-endian length, that many UTF-8 description
bytes, then the gzip member containing the full canonical record. A body of up to
512 UTF-8 bytes appears in full. Longer bodies contribute the longest Unicode scalar
prefix fitting 509 bytes followed by `…`. The original length and hash still refer
to the complete canonical JSON. Ordinary stories and legacy biographies use flags
zero and start the gzip member at byte 48.

The mint proof binds the description and compressed body together through the
payload hash. `FamilyLogicLib` reads only record zero with the biography schema and
copies the bounded excerpt from the first segment. It checks framing and UTF-8.
The shared decoder compares the excerpt with the decompressed content. A custom
writer can submit inconsistent self-reported text that fails this client check.
Update readers before enabling new writers. Older decoders treat the new flag
as unsupported.

The CLI exposes `add-story-record --tokenid <id> --recordindex <index> --title <title> --content <text>` and
`list-story-records --tokenid <id> --offset <offset> --limit <limit>` through Hardhat.
The append index must equal `totalRecords`, which includes the mint biography when present.
`--title` is optional and defaults to an empty string. `mint-nft` accepts an optional
`--storytitle <title>` alongside `--story <text>`; a nonblank biography title requires biography
content. Both titles are encoded in the archived payload without changing the Solidity ABI or
contract storage layout.

Historical imports default to `disclosureMask: 0` and `publishStory: false`. File-level values
apply to each member unless overridden for that member. Only enable `publishStory` to
publish the biography. A supplied `nickname`, `avatarHex` or separate `storyData` record
is public independently of these switches. The bundled examples opt in explicitly.

Historical imports accept `person.storyTitle` for the mint biography and `{ "title": "...",
"content": "..." }` entries within `storyData`. String entries use an empty title. If a long
source entry is split into records, each part retains the exact same title; resume validation
checks titles alongside content, classification and attachment.

`dev:seed` and `seed:net` require `PRIVATE_KEY` and sign all person creation, endorsement, NFT
minting and story append transactions with that wallet, including on localhost. A missing or
invalid key, or a wallet with no native balance, stops the script before seeding. Run `dev:fund`
first on localhost (already included in `dev:all`).

Historical files target version 1. The importer checks the proxy's `PersonVersionAdded` event
in the confirmed receipt against the signer, person and parent references. If a concurrent
addition assigned a different version number, the file stops before dependent writes.
On resume, it checks the relationships returned by `personVersionAt(personHash, 0)` and
searches version 1 from newest to oldest for an NFT owned by the signer. A failed progress
read, incomplete page or relationship mismatch stops that file.

The importer reports endorsement and mint failures by person and step. It also reports pending
records that cannot be appended after a transfer or seal. In these cases, it continues with
the remaining people and files and preserves the counts of completed writes. If any file
failed, the command exits with a nonzero status. An existing endorsement for this version and
an explicit `mintNFT: false` are valid. Changing `PRIVATE_KEY` leaves existing NFT ownership and
creators intact.

## DeepFamilyReader.sol - Aggregated Read Contract

Use the Reader for details and paginated queries. See the
[batch read report](batch-read-optimization.md) for implementation costs and benchmarks.
`DeepFamilyReader` is constructed after Archive binding with the DeepFamily proxy address. It
validates the proxy's configured Archive and the Archive's reverse `DEEP_FAMILY` binding, then
stores both as immutables. Write calls continue to target `DeepFamily`.

Both detail queries return the relationship in `version`. Read `version.personHash`,
`version.versionIndex` and `version.endorsementCount` from that struct. Deploy a Reader that
matches the proxy implementation and update the Family, Archive and Reader ABIs together.
The Reader probes `packedStatsPage`, `parentLinkRecords` and `versionTokenRecordsPage` during
deployment. The last function replaces `versionTokensPage` and returns one array of
`VersionToken` records. The deployment tools and frontend also probe the explicit-viewer interface.

This release changes the Reader ABI. Supply `viewer` as the final argument to
`getVersionDetails`, `listVersionEndorsements`, `getVersionSummaries` and
`getVersionDetailsBatch`. The zero address skips the pin lookup. The caller can request
any public preference. The display ID is the pinned ID when nonzero and the latest ID
otherwise. Clients can sum each row's `tokenCount` and request the matching NFT slices.

`listVersionEndorsements`, `listUserEndorsements`, `listVersionTokens` and `listChildren`
now return an array of records followed by the page metadata. Update decoders even for
functions that kept their input selectors. A user endorsement stores `personHash`,
`versionIndex`, `endorsementCount`, `latestTokenId` and `endorsedTokenId`. A zero endorsed
ID selects the contributor. The historical importer reads version one with
`listVersionEndorsements(hash, 0, 1, address(0))`. This replaces separate calls for the
version count, the removed `versionEndorsementCount` getter and the mint summary.

Story queries return
hash-bound BlobRef and StoryRecordRef tuples. The shared archive reader fetches and verifies
those payloads through `eth_getCode`.

### Query Functions (Paginated)

Offsets are zero-based and version numbers are one-based. The Reader limits owner
and profile batches to 50 entries, story pages to 100 records and all other pages to 200.
Every `list*` response contains a single array, the total, `hasMore` and `nextOffset`.
`nextOffset` is the end
of the returned window. Keep the current request offset to navigate back from a short final page.

Use the Reader for pagination. It validates the request, computes the available window,
and assembles the public result. [DeepFamilyReads](../contracts/family/DeepFamilyReads.sol)
is an abstract base inherited by the proxy implementation. It reads exact ranges of versions,
children, endorsement details, trusted accounts and NFT ownership in bounded batches. Its
functions remain in the DeepFamily ABI. Running each loop next to storage keeps the number
of calls through the proxy constant per page. The Archive provides
`storyRecordsPage(tokenId, start, count)` for one NFT's references and
`storySummaries(tokenIds)` for the state and initial reference of up to 100 NFTs.
Every nonempty range must fit the stored list. `isVersionEndorsedByAny` accepts up to 200
accounts per call. For larger lists, query groups of 200 until one matches.

Deploy the Reader, Archive, lineage index and DeepFamily from the same release. The Archive
and index expose `DEEP_FAMILY()` through `FamilyBound`. DeepFamily checks this reverse binding
separately from the current ERC-165 interface IDs and module kinds.

#### Version Queries

```solidity
function getVersionDetails(bytes32 personHash, uint256 versionIndex, address viewer)
  external view returns (PersonVersion memory version, uint256 latestTokenId, uint256 tokenCount, uint256 pinnedTokenId)
function listPersonVersions(bytes32 personHash, uint256 offset, uint256 limit) external view returns (PersonVersion[] memory, uint256, bool, uint256)
function listVersionEndorsements(bytes32 personHash, uint256 offset, uint256 limit, address viewer)
  external view returns (VersionStats[] memory items, uint256 totalVersions, bool hasMore, uint256 nextOffset)
function listUserEndorsements(address user, uint256 offset, uint256 limit)
  external view returns (UserEndorsement[] memory items, uint256 totalCount, bool hasMore, uint256 nextOffset)
```

Each `VersionStats` row contains `versionIndex`, `endorsementCount`, `latestTokenId`,
`tokenCount` and `pinnedTokenId` in that order.
`listVersionOptions(personHash, offset, limit)` returns the version number, contributor,
timestamp, active endorsement count and latest token ID for each option, together with
the total version count and pagination fields.

`getVersionSummaries(versions, viewer)` accepts up to 200 `(personHash, versionIndex)`
pairs. Each result includes `exists`, the active count, the latest token ID, the token
count and the viewer's pin. Missing versions have `exists = false`. The output preserves
order and duplicates. `getVersionDetailsBatch(versions, viewer)` adds a parallel
`PersonVersion[]` with the complete relationships. An explicit viewer selects a public
preference and grants no permissions. The zero address always gets a zero pin.

`getVersionLinks(refs)` returns only the person hash, version number and two parent hashes
for up to 200 version references, preserving order and duplicates. Missing references yield
an all-zero row. Existing versions without parents keep their nonzero version number.
For a continuous window, `listVersionLinks(personHash, offset, limit)` returns the same
rows together with `totalVersions`, `hasMore` and `nextOffset`.
The proxy returns two hashes per reference and an existence bitmap. The Reader checks
the response and assembles the rows without loading any NFT fields.

For a targeted inheritance scan, compare `getLineageSources()` with the expected family
and index addresses and the index's reverse binding. `getLineageEndorsement(hash, account)`
returns the active family version alongside the index's version and timestamp.
The Reader raises `InvalidBatchResult` for an endorsed NFT without an active version.
A contributor endorsement has an active version and a zero token ID. Clients must
reject conflicting versions before checking the indexed path. Use the same block
for the entire scan.

#### Family Tree Queries

```solidity
function listChildren(bytes32 parentHash, uint256 parentVersionIndex, uint256 offset, uint256 limit)
  external view returns (ChildRef[] memory items, uint256 totalCount, bool hasMore, uint256 nextOffset)
```

#### NFT Queries

```solidity
function getNFTDetails(uint256 tokenId)
  external view returns (PersonVersion memory version, NFTTypes.NFTProfile memory profile, uint256 cumulativeEndorsementCount)
function listVersionTokens(bytes32 personHash, uint256 versionIndex, uint256 offset, uint256 limit)
  external view returns (VersionToken[] memory items, uint256 totalCount, bool hasMore, uint256 nextOffset)
```

| Reader call | Result |
| --- | --- |
| `getNFTProfile(tokenId)` | Public profile with an optional avatar reference. |
| `getNFTProfiles(ids)` | Public profiles in input order, with duplicate IDs preserved. |
| `versionTokenAt(personHash, versionIndex, index)` | Token ID, current owner and lifetime count at a zero-based mint index. |
| `listOwnedNFTs(owner, offset, limit)` | Token ID, person hash, version, disclosed name, nickname and avatar presence in ERC-721 enumeration order. |
| `listOwnedRecords(owner, offset, limit)` | The same ownership window with empty presentation fields for independent profile recovery. |

Each `VersionToken` contains `tokenId`, `owner` and `cumulativeEndorsementCount`.
`listVersionTokens` returns an empty page for an existing version with no mints and
raises `InvalidVersionIndex` for a missing version. It raises `InvalidBatchResult`
if the mint count and latest token ID disagree about whether any mints exist.
`versionTokenAt` raises `InvalidPersonHash` for a zero hash, `InvalidVersionIndex` for a
missing version and `RecordIndexOutOfRange` for a missing mint on an existing version.
Both owner queries return `items`, `totalCount`, `hasMore` and `nextOffset`.
The Reader returns the profile and avatar reference without rendering a data URI.
When `profile.avatar.payloadLength` is positive, call `DeepFamily.tokenURI(tokenId)`
separately for visible thumbnails and full images.

The version's active count can decrease on cancellation. The NFT's `cumulativeEndorsementCount`
keeps all successful selections of that NFT and is also available through `DeepFamily.tokenRecord`.

#### Endorsement queries

`listUserEndorsements(user, offset, limit)` pages through active endorsements.
`listTrustedEndorsers(personHash, versionIndex, offset, limit)` pages through recommended
accounts. Use `isVersionEndorsedByAny(personHash, versionIndex, accounts)` to check for
membership.

#### Story Queries

```solidity
function getStoryState(uint256 tokenId) external view returns (IDeepFamilyArchive.StoryState memory state)
function getStorySummaries(uint256[] calldata tokenIds) external view returns (StorySummary[] memory rows)
function getStoryRecordRef(uint256 tokenId, uint64 index) external view returns (IDeepFamilyArchive.StoryRecordRef memory record)
function listStoryRecords(uint256 tokenId, uint256 offset, uint256 limit) external view returns (IDeepFamilyArchive.StoryRecordRef[] memory records, uint256 totalRecords, bool hasMore, uint256 nextOffset)
```

`getStorySummaries` accepts up to 100 existing token IDs and preserves input order.
Each row contains the Archive `state` and the first record reference in `initial`.
Ignore `initial` when `state.totalRecords` is zero. A first record with
`STORY_BIOGRAPHY_SCHEMA_ID` is the mint biography and counts toward the Archive
total. A first record with any other schema is an ordinary record. The Reader
returns only references, so clients can fetch and verify selected payloads separately.
For multiple IDs the Reader checks the mint counter once. For one ID it reads the
Archive state first. Only a mint or the NFT holder can create a record, so a positive
count lets the Reader fetch the initial reference immediately. For an empty state
the Reader checks `ownerOf` to distinguish a valid empty Archive from a missing NFT.
Both profile and summary queries reject the first invalid ID with
`ERC721NonexistentToken`. These optimizations rely on contiguous IDs starting at one
and the absence of burns. Adding a burn path would require checking every ID,
including a single NFT that already has records.

The Archive retains its original ERC-165 interface ID and advertises the
[summary extension](../contracts/interfaces/IDeepFamilyArchiveSummaries.sol) at
`0x4043a59b`. Both Family and Reader require the extension. An existing proxy with a
permanently bound older Archive cannot switch Archive addresses. Use a matching fresh
deployment for this release. Upgrading only the Reader cannot add the extension to
an existing Archive or transfer its stored records.

### Events System

#### Core Events

```solidity
event PersonVersionAdded(
  bytes32 indexed personHash,
  uint256 indexed versionIndex,
  address indexed addedBy,
  uint256 timestamp,
  bytes32 fatherHash,
  uint256 fatherVersionIndex,
  bytes32 motherHash,
  uint256 motherVersionIndex
);

event PersonVersionEndorsed(
  bytes32 indexed personHash,
  address indexed endorser,
  uint256 versionIndex,
  uint256 indexed tokenId,
  address recipient,
  uint256 recipientShare,
  address protocolRecipient,
  uint256 protocolShare,
  uint256 endorsementFee,
  uint256 timestamp
);

event EndorsementCancelled(
  bytes32 indexed personHash,
  address indexed user,
  uint256 versionIndex,
  uint256 timestamp
);

event PinnedTokenChanged(
  bytes32 indexed personHash,
  uint256 indexed versionIndex,
  address indexed account,
  uint256 tokenId
);

event TrustedEndorserAdded(bytes32 indexed personHash, uint256 indexed versionIndex, address indexed account);

event TrustedEndorserRemoved(bytes32 indexed personHash, uint256 indexed versionIndex, address indexed account);

event PersonNFTMinted(
  bytes32 indexed personHash,
  uint256 indexed tokenId,
  address indexed owner,
  uint256 versionIndex,
  uint256 disclosureMask,
  uint256 timestamp
);

event PersonHashZKVerified(bytes32 indexed personHash, address indexed prover);

event TokenRewardDistributed(
  address indexed miner,
  bytes32 indexed personHash,
  uint256 indexed versionIndex,
  uint256 reward
);

event EndorsementFeeUpdated(uint256 previousBps, uint256 newBps);

event CircuitVerifierSet(uint8 indexed purpose, uint32 indexed circuitId, address indexed adapter);

event ArchiveSet(address indexed archive);

event LineageIndexSet(address indexed lineageIndex);
```


### Key Storage Mappings

```solidity
mapping(bytes32 => PersonVersion[]) internal personVersions;                  // Person hash => versions array
mapping(bytes32 => mapping(bytes32 => bool)) public versionExists;            // Duplicate prevention
mapping(bytes32 => mapping(address => Endorsement)) internal _endorsements;    // Active version, chosen NFT and list position
mapping(bytes32 => mapping(uint256 => ChildRef[])) public childrenOf;         // Parent-child relationships
mapping(uint256 => TokenRecord) internal _tokens;                            // Person, version and cumulative endorsements
mapping(uint256 => NFTTypes.NFTProfile) internal _nftProfiles;
mapping(bytes32 => uint256) public cumulativeDisclosureMaskByPerson;
mapping(bytes32 => mapping(uint256 => uint256[])) internal _versionTokens;     // Version NFTs in mint order
address public deepFamilyToken;
mapping(uint8 => mapping(uint32 => address)) public verifierRegistry;         // purpose => circuitId => adapter
address public archive; // One-time protocol binding
address public lineageIndex; // One-time lineage index binding, appended after rewardClaimedByPerson
mapping(bytes32 personHash => mapping(uint256 versionIndex => mapping(address account => uint256 tokenId)))
  public pinnedTokenIdOf;
```

`PersonVersion` packs its three `uint64` version indices and active endorsement count into one slot.
`TokenRecord` packs its `uint64` version index and `uint192` cumulative endorsement count together.
`Endorsement` uses one slot for the version, NFT and one-based position in `userEndorsedPersons`.
The mint counter is checked before assigning a token ID that must fit in the endorsement record.

Story references and state live in the private `_storyRecords` and `_storyStates` mappings of
`DeepFamilyArchive`. `DeepFamily` stores only the archive binding.

### Access Control & Security

#### Permission Model

- **Open Submission**: Anyone can add person versions with valid ZK proofs
- Paid endorsements require sufficient DEEP balance and allowance. A zero fee requires neither.
- **NFT Holder Rights**: Append or seal Story records. Token profiles have no edit method.
- **Immutability**: Sealed public stories cannot be modified

#### Security Features

- **50+ Custom Errors**: Explicit revert reasons for all failure cases
- **Reentrancy Guards**: `ReentrancyGuardTransient` (EIP-1153) on all external value transfers
- **Input Validation**: Comprehensive parameter checking with constraints
- **Native-Currency Rejection**: Contract rejects direct native-currency transfers (ETH on Ethereum,
  CFX on Conflux eSpace; receive/fallback revert)
- **Permanent ZK Routing**: Each `(purpose,circuitId)` adapter route is once-set and can neither be
  replaced nor cleared; the contract never designates one route as current or newer
- **Atomic Version Storage**. Proof verification, duplicate marking, version creation and lineage indexing complete in the same transaction.

## Upgradeability & Governance (UUPS)

`DeepFamily` is deployed as a **UUPS (ERC-1967) proxy**, so its logic can evolve while its address
and state persist. The other contracts are **not**
upgradeable by design: `DeepFamilyToken` (the value contract is kept minimal/immutable),
`DeepFamilyArchive`, `DeepFamilyReader` (immutable bindings; redeploy to change read logic), the ZK
verifiers, the verifier adapter, and the libraries.

### Proxy & Initialization

- The proxy is a thin `ERC1967Proxy` wrapper (`contracts/proxy/UUPSProxy.sol`).
- The implementation disables initializers in its constructor (`_disableInitializers()`), so the
  logic contract can never be initialized directly — only the proxy is, exactly once.
- `DeepFamily.initialize(token, initialOwner)` binds the token and assigns the initial owner once.
  The implementation bytecode fixes the address of the linked `FamilyLogicLib`.

### Upgrade Authorization & Governance

- Upgrades are gated by `_authorizeUpgrade(newImplementation) onlyOwner` on the proxy.
- Intended production owner is **`GovernanceTimelock`** (an OpenZeppelin `TimelockController`)
  whose `PROPOSER`/`CANCELLER` and `EXECUTOR` roles are held solely by a production **Safe Proxy**.
  The Safe approval policy decides _who_ can propose or execute; the Timelock separately
  enforces a public delay so the community can audit, exit, or cancel before a change lands.
- The same Timelock is the **DEEP protocol treasury**. Paid endorsements send their protocol share
  to `DeepFamily.owner()`, which is the Timelock in production. A treasury transfer is therefore a
  Timelock operation and must pass the Safe Proxy plus the configured delay. This token
  balance is unrelated to ERC-20 ownership: `DeepFamilyToken.owner()` remains `address(0)`.
- On live networks the deployment refuses to keep upgrade authority on an EOA:
  `GOVERNANCE_TIMELOCK_ADDRESS` identifies an already-deployed `GovernanceTimelock`, which must
  match the current runtime bytecode and have a non-zero delay. New Mainnet deployments require
  at least 7 days (`604800` seconds). Ownership of `DeepFamily` is handed over after wiring.
  Local/simulated networks keep the deployer as
  `DeepFamily.owner()` for test flows.
- `DeepFamilyToken` is deliberately outside Timelock **administrative ownership**. Its deployer owner
  exists only to authorize the one-time reciprocal binding. A successful
  `token.initialize(DeepFamily)` atomically sets `owner()` to `address(0)` on every network; Token
  contract ownership is never transferred to the multisig or Timelock, and the binding cannot be
  changed afterward. The Timelock can still hold and transfer its own DEEP balance like any account.
- A Safe must not be assigned as `DeepFamily.owner()` directly: that would remove the Timelock
  delay. `GOVERNANCE_SAFE_ADDRESS` identifies the Safe Proxy contract. Live deployment requires it
  to contain contract code, expose
  `getOwners()` and `getThreshold()` state with threshold at least 2, and to be the sole holder of
  the timelock's `PROPOSER_ROLE`, `CANCELLER_ROLE`, and `EXECUTOR_ROLE`. It rejects EOAs,
  single-signer policies, lookalike contracts that merely expose `getMinDelay()`, open roles, and
  extra role holders.

The one-time `archive` setter and once-set verifier routes are protocol invariants expected
of every supported implementation. Because DeepFamily remains a governed UUPS proxy, a malicious
upgrade could deliberately violate storage semantics; the storage-layout and release gates reduce
accidental changes but are not an immutable trust root.

#### Protocol component order

A fresh deployment wires protocol components in this order:

```text
Token
→ PoseidonT5 for the lineage index and FamilyLogicLib for DeepFamily
→ Groth16 verifiers and their adapter
→ DeepFamily implementation and ERC-1967 proxy
→ initialize proxy with the token and owner, then bind the Token to DeepFamily
→ DeepFamilyArchive(proxy)
→ proxy.setArchive(archive) exactly once
→ DeepFamilyReader(proxy), after Archive binding
→ proxy.setCircuitVerifier(purpose,circuitId,adapter) for each permanent route
→ PoseidonT3/T4/T6 libraries, then DeepFamilyLineageIndex(proxy) linked to T3–T6
→ proxy.setLineageIndex(index) exactly once
→ ShieldedNativePool(lineage index, shared verifier adapter)
→ ShieldedPoolFactory(DEEP token, lineage index, adapter, native pool), creating ShieldedErc20Pool for DEEP
→ transfer DeepFamily ownership to the validated governance Timelock on live networks
→ verify proxy/implementation slot, linked libraries, Archive reverse binding, Reader immutables, routes,
  parameterized runtimes, and release-manifest hashes
```

The Archive must bind the proxy, not the implementation. Archive and Reader immutables change their
deployed runtime bytes, so release validation computes expected runtime hashes with the actual
deployment arguments rather than treating every instance as byte-identical.

#### Production setup

For a new Conflux eSpace Mainnet governance wallet, configure the approved deployer, exactly three
distinct EOA/hardware-wallet owner addresses in their final order, a fixed
`EVM_MAINNET_SAFE_SALT_NONCE`, and a separate Safe factory-call budget in
`EVM_MAINNET_SAFE_MAX_NATIVE`. The `--chain espace` command interprets that shared setting as CFX;
set it explicitly for the current plan/execution rather than carrying it across chains.
`GOVERNANCE_SAFE_PROFILE` selects the pinned implementation and three-owner, 2/3 policy; it is not
an address. Keep `GOVERNANCE_SAFE_ADDRESS` empty, then generate a read-only plan:

```bash
npm run mainnet:safe -- --chain espace --plan
```

The creator supports only canonical Safe v1.3.0, the exact ordered three-owner setup, and threshold
`2`. Owner order and salt both change the deterministic address. After independent review, pass the
exact printed digest to the explicit execute command:

```bash
npm run mainnet:safe -- --chain espace --execute --digest 0x...
```

Rerunning that command with the same digest safely resumes the one factory call. Only a hashless
checkpoint recovery adds `--recovery-tx 0xTransactionHash`. The creator reads only public addresses;
owner private keys, signatures, seed phrases, and keystores must remain in the controllers' external
signing system.

Before protocol release, two real owners must externally execute the documented refund-free
`0 CFX`, empty-calldata `CALL` to `EVM_MAINNET_EXPECTED_DEPLOYER`. Put the outer transaction
hash in `EVM_MAINNET_SAFE_ACCEPTANCE_TX` and run:

```bash
npm run mainnet:safe -- --chain espace --status
```

Only after that read-only validation should the reviewed Safe Proxy address be copied to
`GOVERNANCE_SAFE_ADDRESS`. Do not configure `GOVERNANCE_TIMELOCK_ADDRESS` for a fresh Mainnet
release: the orchestrator deploys and checkpoints the Timelock itself. That setting is reserved as
a temporary input for a later manual/reuse/upgrade command that explicitly needs an existing
Timelock. The release requires this acceptance to be the Safe's first and only
execution (`nonce == 1`); do not submit another Safe transaction before release planning and
execution finish.

Next reserve the deployer EOA, query its exact pending nonce, and freeze the manifest-ready eSpace
deployment projection before producing the final testnet rehearsal evidence:

```bash
npm run build
npm run mainnet:projection -- --chain espace \
  --deployer 0xReviewedDeployer \
  --nonce 123
```

Copy the output's exact `deployments` object into `protocol-release-manifest.json`, commit the
chain-specific release state, run `npm run release:preflight`, and rerun eSpace acceptance in
`release-rehearsal` mode from that exact commit. Any nonce, artifact, manifest, or commit drift
requires a new projection, preflight, and rehearsal. The release planner independently rejects a
chain ID, address, immutable, artifact, runtime, or stable-projection mismatch before broadcast.

Then run the protocol release plan command with its separate CFX budget, block-confirmation count,
finality timeout, and testnet evidence:

```bash
npm run mainnet:release -- --chain espace --plan
```

Before this command can plan a release, the development proving keys must have been replaced with
`npm run zk:setup` as described in [zk-ceremony.md](zk-ceremony.md), every generated
artifact must have been reviewed and committed together, `npm run release:preflight` must pass from
that clean commit, and a successful eSpace `release-rehearsal` must have automatically published the
exact schema-v1 `releaseReady=true` evidence to the chain-specific, Git-ignored
`tmp/release-evidence/espace-release-rehearsal.json`. The Mainnet release reads that fixed file
automatically and rejects a missing file or evidence from an older commit, a different artifact
input, or a different production `MIN_DELAY >= 604800`. Diagnostic, failed, and recovery acceptance
runs never overwrite the published evidence. The default ZK setup records one Phase 2 contributor
under `trustModel=single-operator`; this is
independent of the three-owner, 2/3 governance Safe.

Acceptance modes deliberately prove different things:

- `diagnostic` uses the built-in 30-second Testnet delay and runs all four real governance windows.
  It is fast lifecycle coverage and never release evidence.
- `release-rehearsal` deploys the initial production shape with `MIN_DELAY >= 604800`, but schedules
  no Timelock operation and waits zero Timelock windows. Its schema-v1 report contains no Mock,
  upgrade, or governance migration and records `evidenceType=initial-mainnet-release` with
  `governanceLifecycleIncluded=false`.
- a fresh Mainnet release follows the same zero-wait shape. Its 7-day Timelock delay constrains
  the first future governance operation, not deployment itself.

The plan command is always read-only. After review, at least two current Safe owners sign the
complete printed EIP-191 plan-approval message externally. Store the printed digest and signatures
in the operation-specific, Git-ignored
`tmp/release-evidence/espace-mainnet-release-approval.json` file containing exactly these fields:

```json
{
  "planDigest": "0x...",
  "signatures": ["0xFirstOwnerSignature...", "0xSecondOwnerSignature..."]
}
```

Then execute or resume with:

```bash
npm run mainnet:release -- --chain espace --execute --approval-file tmp/release-evidence/espace-mainnet-release-approval.json
```

For a hashless protocol checkpoint, put the exact runner-label-to-transaction-hash mapping in a
separate Git-ignored `tmp/release-evidence/espace-mainnet-release-recovery.json` file and add
`--recovery-file tmp/release-evidence/espace-mainnet-release-recovery.json` to that execute command. The
orchestrator deploys and validates the Timelock before the protocol, records an atomic checkpoint,
verifies every source, waits for finalized coverage, and validates the terminal governance state.
It does not write test person/NFT/story data to Mainnet. Full configuration and recovery
instructions are in the
[eSpace Mainnet release runbook](espace-mainnet-release.md).

Ethereum uses a separate guarded profile rather than changing the eSpace command's network. The
equivalent fixed entries are:

```bash
# Destructive Sepolia acceptance; chain ID is fixed to 11155111.
npm run acceptance -- --chain ethereum

# Ethereum Mainnet Safe plan, digest-bound execute, and read-only owner-smoke validation.
npm run mainnet:safe -- --chain ethereum --plan
npm run mainnet:safe -- --chain ethereum --execute --digest 0x...
npm run mainnet:safe -- --chain ethereum --status

# Ethereum Mainnet protocol plan and approval-file-bound execute.
npm run mainnet:release -- --chain ethereum --plan
npm run mainnet:release -- --chain ethereum --execute --approval-file tmp/release-evidence/ethereum-mainnet-release-approval.json
```

The Ethereum production flow requires
`GOVERNANCE_SAFE_PROFILE=ethereum-safe-1.3.0-2of3`, a canonical Safe v1.3.0 L1 singleton,
exactly three ordered EOA owners with threshold `2`, ETH-denominated values in the shared
`EVM_MAINNET_SAFE_MAX_NATIVE` and `EVM_MAINNET_MAX_NATIVE` budget settings, a real Etherscan API key,
reviewed production ZK setup artifacts, and an exact Sepolia schema-v1 fresh-release rehearsal
report automatically published at the chain-specific, Git-ignored
`tmp/release-evidence/ethereum-release-rehearsal.json`. The Ethereum Mainnet release reads that fixed
file automatically and rejects it when missing or tied to an older commit; diagnostic, failed, and
recovery acceptance runs do not overwrite it. Safe planning and execution are separate commands;
the execute command requires the exact reviewed digest through `--digest`. Protocol release planning
and execution are also separate commands. Release execution requires an operation-specific approval
JSON file with the exact printed `planDigest` and distinct valid EIP-191 `signatures` from at least
two current Safe owners over the complete printed approval message. A Safe hashless-checkpoint
recovery uses `--recovery-tx`, while protocol recovery uses a separate runner-label-to-hash JSON file
at `tmp/release-evidence/ethereum-mainnet-release-recovery.json` through `--recovery-file`. These
transient authorization and recovery values do not belong in long-lived environment configuration.

As with eSpace, the repository never accepts a production Safe owner's private key. After Safe
deployment, two real owners must externally execute the exact refund-free zero-ETH smoke
transaction. `npm run mainnet:safe -- --chain ethereum --status` validates its public outer transaction hash;
the protocol release requires that smoke transaction to remain the Safe's first and only execution
(`nonce == 1`).

Complete Ethereum environment, digest review, execution, checkpoint and recovery instructions are
in the [Ethereum Mainnet release runbook](ethereum-mainnet-release.md).

For manual deployment on another supported network, or an explicitly reviewed recovery, deploy the
Timelock first with one Safe Proxy. The deploy script requires `MIN_DELAY` and
`GOVERNANCE_SAFE_ADDRESS` explicitly on every non-local network, validates the delay as a positive
safe integer, and requires at least `604800` seconds (7 days) on Ethereum Mainnet and Conflux eSpace
Mainnet. Testnet diagnostic runs may use shorter delays. It also checks the
`getOwners()`/`getThreshold()` state. This confirms the reported threshold and owners, but it does
not independently attest the Safe implementation or bytecode; verify the wallet deployment,
signer policy, modules, and guards before funding or transferring ownership.

Conflux eSpace is an EVM-compatible execution environment within Conflux Network, not an Ethereum
L2. Its guarded flow rehearses on `confluxTestnet` and releases on `conflux`; the guarded Ethereum
flow rehearses on `sepolia` and releases on `mainnet`. EVM compatibility does not make their
production controls interchangeable. eSpace pins the canonical Safe v1.3.0 L2 singleton, CFX,
Conflux charging, Conflux RPC/ConfluxScan and `deployments/conflux/`; Ethereum pins the canonical
Safe v1.3.0 L1 singleton, ETH, receipt `gasUsed`, Sepolia Blockscout, Mainnet Etherscan and
`deployments/mainnet/`.
`CONFLUX_TESTNET_RPC_URL` and `CONFLUX_RPC_URL` override the corresponding eSpace RPC endpoint;
blank or whitespace-only values use the official public endpoints configured in the project.
`ETHEREUM_SEPOLIA_RPC_URL` and `ETHEREUM_MAINNET_RPC_URL` explicitly select Ethereum endpoints;
when blank, the project can derive them from `INFURA_API_KEY`.

The named `espace:*` and `ethereum:*` npm entries select immutable profiles in code and verify the
raw chain ID. Do not invoke lower-level entry scripts with an arbitrary `--network`, copy an
authorization digest between profiles, or point one profile at another chain. Safe singleton type,
plan-digest domain, currency budget, wallet derivation, gas accounting, explorer policy, report
directory and checkpoints all form part of the reviewed evidence.

Here `GOVERNANCE_SAFE_ADDRESS` is the Safe Proxy that receives the Timelock's proposer, canceller,
and executor roles. `GOVERNANCE_TIMELOCK_ADDRESS` is the already-deployed Timelock that becomes
`DeepFamily.owner()`; pass it only to the exact manual/reuse/upgrade command that needs it. Fresh
Mainnet release does not configure this address because its orchestrator deploys the Timelock.

The wrapper internally fixes the external admin to `address(0)`, makes role membership enumerable,
and restricts `grantRole`, `revokeRole`, and `renounceRole` to timelock self-calls. OpenZeppelin's
timelock still grants `DEFAULT_ADMIN_ROLE` to itself, so roles can be migrated, but only by scheduling
and executing a delayed timelock operation. A zero delay is rejected both initially and on updates.
The 7-day minimum is enforced by Mainnet deployment and production release tooling, rather than
as a permanent contract floor. Governance can later lower it through a self-call that first waits the
current delay.

```bash
# Advanced stepwise example: temporary overrides using the actual testnet Safe Proxy.
MIN_DELAY=604800 GOVERNANCE_SAFE_ADDRESS=0xSafeProxy... \
  npm run deploy:timelock --net=confluxTestnet

# Use the resulting Timelock address, not the Safe Proxy, as the protocol owner.
GOVERNANCE_TIMELOCK_ADDRESS=0xTimelock... GOVERNANCE_SAFE_ADDRESS=0xSafeProxy... \
  npm run deploy:net --net=confluxTestnet
```

On Ethereum and eSpace mainnet, the shared deployment path checks the approved ZK manifests, ceremonies, and compiled artifacts before sending its first transaction. Local development can use development keys. Use the same verified artifacts for final acceptance and mainnet deployment.

`deploy:timelock`, `deploy:net`, and one-contract `verify:net` do not provide the mainnet
orchestrator's single release digest, cross-phase checkpoint, automatic complete verification,
finalized coverage, or terminal-state report. Do not mix manual commands with an active
guarded checkpoint: `deployments/conflux/mainnet-release-state.json` for eSpace or
`deployments/mainnet/mainnet-release-state.json` for Ethereum.

To verify contracts on ConfluxScan, run for example
`npm run verify:net --net=confluxTestnet -- 0xContractAddress`, appending constructor arguments
when that contract has them.
When `EXPLORER_API_KEY` is blank, the configuration supplies ConfluxScan's non-secret `espace`
placeholder automatically. Sepolia uses Hardhat's API-key-free Blockscout provider:
`npm run verify:net --net=sepolia -- 0xContractAddress`.
Ethereum Mainnet retains Etherscan and requires a real `EXPLORER_API_KEY`; do not reuse the
Conflux placeholder for Mainnet verification.

Only in-process simulated networks and a `localhost` connection to a non-Mainnet chain permit the
local defaults (`MIN_DELAY=120` with the deployer as role holder). A remote HTTP network is treated
as live even if it uses chain ID 31337. Mainnet checks use the RPC's actual chain ID.

#### General owner operations

The deployment and governance tools verify a reference proof before registering a permanent
verifier route. The built-in sample uses the current proving artifacts. For a different circuit
or encoding, pass `--proof-sample <file>` with JSON fields `purpose`, `circuitId`,
`proofEncodingId`, `proofData` and `publicSignals`.

The default person proof descriptor uses ID 1 for a fresh development deployment. If an
existing proxy has already registered the earlier verifying key under that ID, register the
updated verifier under a fresh person circuit ID and set the client proof descriptor for that
deployment to the same ID. Existing person hashes and stored versions remain readable.

Use `governance-schedule` and `governance-execute` for ordinary `onlyOwner` configuration. For
example, `updateEndorsementFee(750)` sets the protocol fee to 750 basis points (7.5%):

```bash
npx hardhat --config hardhat.config.mjs governance-schedule --network confluxTestnet \
  --target main --function updateEndorsementFee --args '[750]'

# Run only after the schedule transaction is mined and the configured delay has elapsed.
npx hardhat --config hardhat.config.mjs governance-execute --network confluxTestnet \
  --target main --function updateEndorsementFee --args '[750]'

# Cancel a still-pending governance or upgrade operation using its printed operation ID.
npx hardhat --config hardhat.config.mjs governance-cancel --network confluxTestnet \
  --target main --operation-id 0x...
```

The two commands must use exactly the same target, function, arguments, and optional `--salt`; these
values derive the operation ID. Omitting `--salt` uses a deterministic value. To schedule the exact
same call again after it has already executed, provide a new bytes32 salt to both commands. Function
arguments are a JSON array; quote large integers as strings so JavaScript cannot round them. A full
signature such as `updateEndorsementFee(uint256)` can be used if a function name is overloaded.

The task resolves only allowlisted deployment targets (`main`), encodes calls against the recorded
ABI, fixes the native-currency value and predecessor to zero, requires at least the timelock minimum
delay, and simulates the target call before scheduling unless `--skip-simulation` is explicitly
supplied. It does not accept an arbitrary destination or raw calldata. `upgradeTo`, `upgradeToAndCall`,
`transferOwnership`, and `renounceOwnership` are rejected: upgrades must pass the dedicated storage
and bytecode checks below, ownership transfers must use the validated migration process, and
renouncing ownership is reserved for an independently constructed and audited final-exit operation.

When the configured CLI signer has the required Timelock role, the task sends the transaction. When
the role belongs to a multisig—or no local private key is configured—it prints `to`, `value`, `data`,
and `operation` for submission through that wallet. The delay starts when the Timelock schedule
transaction is mined, not when the multisig transaction is first proposed.

#### Protocol treasury

The current `GovernanceTimelock` is both `DeepFamily.owner()` and the receiver of the protocol share
of each paid endorsement. Use the read-only status task to verify the Timelock and Token runtimes,
the DeepFamily/Token binding, the Timelock role policy, and its DEEP balance. The report prints both
the raw token-unit balance and its human-readable value, together with symbol/decimals, raw/formatted
total supply, minimum delay, and the multisig threshold:

```bash
npx hardhat --config hardhat.config.mjs treasury-status --network confluxTestnet \
  --contract-name GovernanceTimelock --token-contract-name DeepFamilyToken
```

To transfer 125.5 DEEP from the treasury to a reviewed non-zero recipient, schedule and execute the
same operation through the Safe Proxy:

```bash
npx hardhat --config hardhat.config.mjs treasury-transfer --network confluxTestnet \
  --phase schedule --recipient 0xRecipient... --amount 125.5 \
  --contract-name GovernanceTimelock --token-contract-name DeepFamilyToken

# Run after the multisig's schedule transaction is mined and the delay has elapsed.
npx hardhat --config hardhat.config.mjs treasury-transfer --network confluxTestnet \
  --phase execute --recipient 0xRecipient... --amount 125.5 \
  --contract-name GovernanceTimelock --token-contract-name DeepFamilyToken
```

`--amount` is a human-readable decimal DEEP amount, not the raw 18-decimal integer. The task rejects
zero recipients, the Timelock/Token/DeepFamily addresses as recipients, zero amounts, insufficient
treasury balances, arbitrary tokens, and arbitrary targets. It always resolves
`deployments/<network>/DeepFamilyToken.json`, verifies the exact selected Token and Timelock runtimes
and their binding, and encodes `DeepFamilyToken.transfer(recipient, amount)`. Schedule and execute
must use identical recipient, amount, optional `--salt`, and artifact arguments. Omitting `--salt`
derives a deterministic call-bound value. Scheduling does not reserve DEEP; execution re-checks the
live balance. If the CLI signer lacks the required role, each phase prints generic `to`, `value`,
`data`, and `operation` fields for submission through the Safe Proxy.

This treasury design deliberately puts protocol spending behind the same approval threshold and
public delay as administrative changes. Do not send unrelated or unsupported assets to the
Timelock: the dedicated tooling only manages the deployed DEEP token.

#### Final governance exit

`DeepFamily.renounceOwnership()` is retained at the contract layer, but the ordinary governance
tasks intentionally reject it. Renouncing is not automatically equivalent to decentralization; it
is an irreversible decision to freeze the current implementation and all owner-controlled policy.
After execution, upgrades, new verifier-route registrations, protocol-fee changes, ownership migration, and every
other `onlyOwner` operation become permanently unavailable. Future protocol fee shares are burned
because `owner()` is `address(0)`, while DEEP already held by the Timelock is not automatically
transferred or burned.

There is intentionally no convenience task for this operation. If a final, immutable protocol is a
documented governance objective, first complete an end-state audit, decide and execute the treasury
disposition, publish the exact consequences and calldata, and obtain explicit Safe-owner approval.
Only then construct the raw Timelock `schedule` and `execute` calls for `renounceOwnership()` and
wait the full configured delay. Losing keys or accidentally executing this call provides no recovery
path and must not be treated as a routine maintenance action.

#### Governance status and lifecycle maintenance

Inspect the current Timelock runtime, delay, complete enumerable role membership, inferred multisig
threshold/owners, and an optional operation ID without changing state:

```bash
npx hardhat --config hardhat.config.mjs timelock-status --network confluxTestnet
npx hardhat --config hardhat.config.mjs timelock-status --network confluxTestnet \
  --contract-name GovernanceTimelock --operation-id 0x...
```

The report is marked `DANGER` for a runtime mismatch, zero delay, non-self admin, extra/open/split
role membership, a codeless role holder, an invalid multisig inspection response, a multisig
threshold below 2, a non-zero `DeepFamilyToken.owner()`, or broken bidirectional wiring.
The inspection interface cannot prove the wallet implementation or that a module/guard cannot bypass
the advertised threshold; verify those separately. `--contract-name` defaults to the
current `GovernanceTimelock` artifact and can select a retained versioned artifact for an older
deployment.

If the selected artifact does not expose the required Timelock inspection ABI, the task fails
instead of producing a partial status report.

Replace the Timelock's sole governance Safe Proxy using one atomic batch. The batch first grants all
three roles to the inspected new Safe Proxy, then revokes all three from the expected old Safe
Proxy.
The task rejects a codeless or threshold-1 replacement, unexpected existing role membership, a
non-self admin, and a runtime that does not match the selected `--contract-name` artifact:

```bash
npx hardhat --config hardhat.config.mjs timelock-migrate-multisig --network confluxTestnet \
  --contract-name GovernanceTimelock --phase schedule \
  --old-multisig 0xOldMultisig... --new-multisig 0xNewMultisig...

# Run after the schedule transaction is mined and its delay has elapsed.
npx hardhat --config hardhat.config.mjs timelock-migrate-multisig --network confluxTestnet \
  --contract-name GovernanceTimelock --phase execute \
  --old-multisig 0xOldMultisig... --new-multisig 0xNewMultisig...
```

Use the same optional `--salt` in both phases. `--delay` may be supplied to the schedule phase but
cannot be below the current minimum. Pass the new `GOVERNANCE_SAFE_ADDRESS` to subsequent operator
commands only after the execute transaction and final role state are confirmed. Changing owners or
threshold _inside the same Safe Proxy address_ is a wallet-internal operation and is not delayed by
this Timelock.

Change the minimum delay through a Timelock self-call. The update itself is always scheduled using
the current delay; zero and no-op values are rejected. Raising the delay does not extend operations
that were already scheduled. For example, raise it to 14 days:

```bash
npx hardhat --config hardhat.config.mjs timelock-update-delay --network confluxTestnet \
  --contract-name GovernanceTimelock --phase schedule --new-delay 1209600
npx hardhat --config hardhat.config.mjs timelock-update-delay --network confluxTestnet \
  --contract-name GovernanceTimelock --phase execute --new-delay 1209600
```

To replace the Timelock contract, first deploy a new `GovernanceTimelock` using the intended new
Safe Proxy as a one-command override. Keep the persistent operator environment pointed at the old
governance until migration is confirmed:

```bash
MIN_DELAY=1209600 GOVERNANCE_SAFE_ADDRESS=0xNewSafeProxy... \
  npm run deploy:timelock --net=confluxTestnet
```

Then migrate governance and the DEEP treasury in one atomic `scheduleBatch`/`executeBatch`. The
batch has exactly two calls in this order: `DeepFamily.transferOwnership(newTimelock)`, followed by
an old-Timelock self-call to `sweepERC20(DEEP, newTimelock)`. The sweep reads the complete old
Timelock balance during execution, so it includes protocol fees received while the delay was
running; a zero balance is also valid. `DeepFamilyToken.owner()` remains zero throughout. The
following example redeploys the same runtime. For a code-changing V1-to-V2 migration, replace the
two Timelock artifact arguments with the separately retained versioned artifact names:

```bash
npx hardhat --config hardhat.config.mjs timelock-migrate-owner --network confluxTestnet \
  --phase schedule --old-timelock 0xOldTimelock... --new-timelock 0xNewTimelock... \
  --old-multisig 0xOldMultisig... --new-multisig 0xNewMultisig... \
  --old-contract-name GovernanceTimelock --new-contract-name GovernanceTimelock \
  --proxy-contract-name UUPSProxy --deep-family-contract-name DeepFamily \
  --token-contract-name DeepFamilyToken

npx hardhat --config hardhat.config.mjs timelock-migrate-owner --network confluxTestnet \
  --phase execute --old-timelock 0xOldTimelock... --new-timelock 0xNewTimelock... \
  --old-multisig 0xOldMultisig... --new-multisig 0xNewMultisig... \
  --old-contract-name GovernanceTimelock --new-contract-name GovernanceTimelock \
  --proxy-contract-name UUPSProxy --deep-family-contract-name DeepFamily \
  --token-contract-name DeepFamilyToken
```

This migration requires explicit expected old/new Safe Proxy addresses and explicit artifacts for both
Timelocks, the proxy, the current `DeepFamily` implementation, and the token. It verifies every
selected runtime, both exact role policies and multisig thresholds, non-zero delays, bidirectional
proxy/token wiring, `DeepFamily.owner() == oldTimelock`, and `DeepFamilyToken.owner() == address(0)`.
The old selected Timelock artifact must expose the self-call-only
`sweepERC20(address,address)` function. Keep audited, version-named source/artifacts for every
deployed Timelock; the old and new contracts are deliberately verified independently—for example,
as `GovernanceTimelockV1` and `GovernanceTimelockV2`—and there is no unsafe bypass.
It rejects a new Timelock whose delay is shorter than the old one. If a shorter delay is an
intentional governance decision, first execute `timelock-update-delay` on the old Timelock, then
deploy the replacement with a delay at least equal to that approved value. Pass the new
`GOVERNANCE_TIMELOCK_ADDRESS` to later operator commands only after the ownership and treasury
migration is confirmed. Do not persist this migration override in a fresh-release environment. A directly sent DEEP
dust balance that arrives at the old Timelock after execution is not part of the already-completed
migration and is reported separately rather than making the completed operation appear to fail.

All lifecycle and treasury mutating tasks require an explicit `--phase schedule|execute`, derive a
call-bound deterministic salt, check operation state, and print generic `to/value/data/operation`
fields when no local role-holder signer is available. Preserve the printed
addresses, salt, and operation ID in the governance record. A pending lifecycle operation can be
cancelled with `governance-cancel` while the old Timelock still owns `main`.

### Storage-Layout Safety

- All upgradeable bases use OpenZeppelin v5 **ERC-7201 namespaced storage**, so each leaf contract's
  own variables are the only sequential storage. New state in a future implementation is added by
  **appending variables after the existing ones** (append-only). The leaf contracts intentionally
  carry **no `__gap`** — for a leaf with namespaced parents a gap adds no protection that the
  append-only checker doesn't already provide.
- `npm run storage:check` (`scripts/check-storage-layout.mjs`) diffs the current layout against the
  committed baselines in `storage-layouts/*.json`, and additionally runs a positive mock
  (`DeepFamilyV2Mock` must pass) and a negative mock (`UnsafeUpgradeMock` must fail) so the checker
  cannot silently break. It is part of `npm run contracts:check`.
- The `upgrade-schedule` / `upgrade-execute` Hardhat tasks (`tasks/upgrade-schedule.mjs`,
  `tasks/upgrade-execute.mjs`) additionally validate the _specific_ candidate implementation against
  the proxy baseline and verify the on-chain runtime bytecode (metadata-stripped, library-linked)
  before staging an upgrade through the timelock. When `upgrade-schedule` deploys a candidate, it
  prints an exact source-verification command and exits without scheduling; after explorer
  verification succeeds, rerun with that address in `--implementation` to create the operation.
- The multi-NFT relationship-version layout establishes the initial deployment baseline. Deploy DeepFamily and its Reader together, then configure the frontend with their addresses, the matching ABIs and the deployment start block for event scans.

### Reentrancy Guard

`DeepFamily` uses OpenZeppelin's **`ReentrancyGuardTransient`** (EIP-1153 transient storage). It has
no constructor and no persistent storage, so it is proxy-safe without an initializer, occupies no
storage-layout slots, and is cheaper than the storage-based guard. This requires Cancun-capable
chains (all current targets — Ethereum, Conflux eSpace ≥ v3.0, local Hardhat — support EIP-1153).

### Build Requirements

The upgradeable stack requires **solc 0.8.28**, **`viaIR` enabled**, and **`evmVersion: cancun`**
(OpenZeppelin 5.6 emits `MCOPY`, and `ReentrancyGuardTransient` uses `TSTORE`/`TLOAD`). Ethereum's
EIP-170 deployed-code limit is 24,576 bytes, while Conflux eSpace permits 49,152 bytes. The project
still treats the stricter 24,576-byte ceiling as its conservative cross-network build budget;
without `viaIR`, the `DeepFamily` implementation exceeds that portable budget. The compiler also
emits `storageLayout` so the upgrade-safety checker can diff proxy contracts.
Integrated deployments and the mainnet release workflow verify transient storage
on the selected RPC with a read-only `eth_call` before broadcasting.

See the official Conflux documentation for the
[eSpace EVM compatibility differences](https://doc.confluxnetwork.org/docs/espace/build/evm-compatibility/)
and the [v3.0 transient-storage fix](https://doc.confluxnetwork.org/docs/general/hardforks/v3.0/).

`UNLIMITED_SIZE=true` relaxes the size check only for the local Hardhat development network. It does
not change any live network's code-size rules and must not be used to reason that a Conflux eSpace or
Ethereum deployment is unlimited.

## DeepFamilyToken.sol - DEEP ERC20 Utility Point

**Location**: `contracts/family/DeepFamilyToken.sol`
**Description**: Standard ERC20 utility point with progressive halving issuance mechanics for family tree protocol incentives.

> Disclaimer: The DEEP token is solely a platform utility point used to access and operate DeepFamily functionality. It carries no investment attributes, makes no promise of profit or returns, and must not be used to initiate fundraising, wealth‑management, investment plans, or speculative trading of any kind.

### Mining Constants

```solidity
uint256 public constant MAX_SUPPLY = 100_000_000_000e18;  // 100 billion cap
uint256 public constant INITIAL_REWARD = 113_777e18;      // Initial reward
uint256 public constant FIXED_LENGTH = 100_000_000;      // Fixed cycle length from the 9th cycle onward
```

`getReward()` computes cycle lengths without reading a storage array.

### Progressive Halving Mechanics

**Cycle Progression**:

- Cycles: 1 → 10 → 100 → 1K → 10K → 100K → 1M → 10M → 100M → Fixed 100M
- Each cycle completion halves reward via bit shifting: `INITIAL_REWARD >> cycleIndex`
- Mining stops when the live supply reaches `MAX_SUPPLY` or integer right-shifting makes the next reward zero
- `MAX_SUPPLY` is a hard live-supply ceiling, not a guaranteed final issuance target
- Maximum supply is capped at `100 billion DEEP`; actual scheduled mining issuance may be slightly lower because halvings use integer arithmetic
- Because the cap checks `totalSupply()`, burns create an equal amount of live-supply headroom; the remaining reward schedule and `totalAdditions` still limit subsequent minting
- Once the next integer reward is zero, `totalAdditions` stops advancing and burns cannot restart the exhausted reward schedule

**Reward Calculation**:

```solidity
function getReward(uint256 recordCount) public pure returns (uint256) {
  if (recordCount == 0) revert InvalidRecordCount();

  uint256 countLeft = recordCount;
  uint256 len = 1;

  // The first eight cycles grow by a factor of ten.
  for (uint256 i = 0; i < 8; i++) {
    if (countLeft <= len) return INITIAL_REWARD >> i;
    countLeft -= len;
    len *= 10;
  }

  // The ninth cycle and every later cycle have the same length.
  return INITIAL_REWARD >> (8 + (countLeft - 1) / FIXED_LENGTH);
}
```

### Core Functions

#### Initialization

```solidity
function initialize(address _deepFamilyContract) external
```

- Performs an explicit owner check and can run only once; the deployer owner exists only before binding
- Registers authorized DeepFamily contract address
- Rejects zero addresses, EOAs, contracts that do not expose the expected token binding, and DeepFamily contracts configured for a different token
- On success, automatically transfers Token ownership to `address(0)` in the same transaction
- The Token is never owned by governance and cannot be rebound after initialization
- Do not manually call inherited ownership-transfer/renounce functions during bootstrap; use the integrated deployment so binding and owner retirement occur atomically
- Prevents unauthorized minting after deployment

#### Mining

```solidity
function mint(address miner) external onlyDeepFamilyContract returns (uint256 reward)
```

- **Callable only by DeepFamily contract**
- Checks reward calculation for next addition index
- Enforces MAX_SUPPLY cap with partial reward if needed
- Successful rewards advance `totalAdditions` and set `recentReward` for endorsement pricing
- Returns 0 when `MAX_SUPPLY` is reached or the next integer reward is zero; that call clears `recentReward`, leaves `totalAdditions` unchanged, and emits no `MiningReward` event
- The final positive reward remains in `recentReward` until a later `mint()` call returns zero; reward exhaustion does not clear it automatically

#### Query Functions

```solidity
function recentReward() external view returns (uint256)  // Latest mint result, including zero
function getReward(uint256 recordCount) public pure returns (uint256)  // Reward for specific index
```

### State Variables

| Variable             | Type    | Purpose                                         |
| -------------------- | ------- | ----------------------------------------------- |
| `deepFamilyContract` | address | Authorized minting contract                     |
| `initialized`        | bool    | Prevents re-initialization                      |
| `totalAdditions`     | uint256 | Count of successful reward-generating additions |
| `recentReward`       | uint256 | Latest mint result, including zero; fee basis   |

### Events

```solidity
event MiningReward(address indexed miner, uint256 reward, uint256 totalAdditions);
```

### Access Control

**Restricted Functions**:

- `mint()`: Protected by `onlyDeepFamilyContract` modifier
- `initialize()`: Owner-only before binding; success permanently leaves `owner() == address(0)`

**Security Features**:

- Hard live-supply cap enforcement (never exceeds 100B utility points)
- Progressive halving ensures controlled supply distribution
- One-time contract-code and reciprocal token-binding validation
- Automatic owner removal after binding eliminates residual Token administration
- Custom error types for precise debugging
- OpenZeppelin's secure ERC20 base implementation

## DeepFamilyLineageIndex.sol - Lineage Merkle Index

**Location**: `contracts/family/DeepFamilyLineageIndex.sol`
**Description**: Immutable companion of the DeepFamily proxy. It mirrors endorsements and trusted
endorsers (recommended sources) into two Poseidon LeanIMTs so that a shielded claim can prove
membership without naming the record. Both trees mirror public DeepFamily state in full, so being
indexed reveals nothing DeepFamily does not already publish.
**Upgradeability**: None. It binds the proxy in its constructor (`DEEP_FAMILY`), and the proxy binds
it once through `setLineageIndex`, which checks ERC-165 support, the reverse binding,
and `indexKind() == keccak256("deepfamily.lineage-index.v1")`.

| Tree        | Id  | One leaf per               | Leaf                                                                                            |
| ----------- | --- | -------------------------- | ----------------------------------------------------------------------------------------------- |
| Endorsement | 0   | (person, endorser)         | `Poseidon(1007, identityCommitment, parentsDigest, versionIndex, writtenAt << 160 \| endorser)` |
| Trusted     | 1   | (person, version, account) | `Poseidon(1008, identityCommitment, versionIndex, account)`                                     |

`parentsDigest = Poseidon(1009, fatherIdentityCommitment, motherIdentityCommitment)` is stored per
version by `onVersionAdded`, which also checks `keccak256(bytes32(identityCommitment)) ==
personHash` and emits `VersionIndexed` with all three commitments, because DeepFamily itself keeps
only their Keccak wraps. Changing an endorsement rewrites its leaf with a new `writtenAt`;
cancelling it or removing a trusted endorser writes zero into the leaf. Leaves are never removed.

The v2 index records the proof-bound identity suite in `VersionIndexed`, global pages and
`versionParents`. Minting and inheritance look up the suite for the selected version.

The trees follow zk-kit LeanIMT semantics: a node hash is `PoseidonT3(left, right)` and a node
without a right sibling rises unchanged. Every node stays in storage, so a write recomputes its
path without caller-supplied siblings and concurrent writes never invalidate each other. Each tree
accepts at most `2^64` leaf slots, matching the claim circuit's maximum proof depth; clearing a
leaf does not free its slot.

```solidity
function root(uint8 treeId) external view returns (uint256);
function size(uint8 treeId) external view returns (uint256);
function depth(uint8 treeId) external view returns (uint256);
function CHECKPOINT_RETIREMENT_WINDOW() external view returns (uint256);
function currentCheckpointId() external view returns (uint256);
function getCheckpoint(uint256 checkpointId) external view returns (
  uint256 endorsementRoot, uint256 trustedRoot, uint256 createdAt, uint256 retiredAt
);
function isKnownCheckpoint(
  uint256 checkpointId, uint256 endorsementRoot, uint256 trustedRoot, uint256 asOf
) external view returns (bool);
function identityCommitmentOf(bytes32 personHash) external view returns (uint256);
function parentsDigestOf(bytes32 personHash, uint256 versionIndex) external view returns (uint256);
function endorsementLeafIndex(
  bytes32 personHash,
  address endorser
) external view returns (bool exists, uint256 leafIndex);
function trustedLeafIndex(
  bytes32 personHash,
  uint256 versionIndex,
  address account
) external view returns (bool exists, uint256 leafIndex);
function getMerkleProof(
  uint8 treeId,
  uint256 leafIndex
)
  external
  view
  returns (
    uint256 leaf,
    uint256 proofRoot,
    uint256 proofIndex,
    uint256 proofDepth,
    uint256[] memory siblings
  );

event LeafWritten(uint8 indexed treeId, uint256 indexed leafIndex, uint256 leaf, uint256 root);
event VersionIndexed(
  bytes32 indexed personHash,
  uint256 indexed versionIndex,
  uint256 identityCommitment,
  uint256 fatherIdentityCommitment,
  uint256 motherIdentityCommitment
);
```

`getMerkleProof` reads the current tree state for an allocated `leafIndex` and returns its leaf
value, current root, compact path index, sibling count, and sibling hashes in leaf-to-root order.
It rejects an invalid tree id or an index outside `size(treeId)`. Like zk-kit LeanIMT, it omits
levels without a right sibling: that node rises unchanged, and neither a sibling nor a direction
bit is added. Thus `proofDepth == siblings.length`, and `proofIndex` packs directions only for the
returned siblings: bit `k` is one when the running node is the right child of `siblings[k]`.
`proofIndex` can differ from `leafIndex`. An allocated leaf cleared to zero still occupies its slot
and can be a sibling in another proof. The read visits at most 64 tree levels and does not write
storage. A targeted RPC call reveals `treeId` and `leafIndex` to the RPC provider, which can
correlate the index with public `LeafWritten` events. The client defaults to reconstructing current global pages and subsequent unfiltered updates.
Users may explicitly select direct chain paths; a view read uses no transaction gas in either mode.

Every actual root change creates a monotonically numbered checkpoint containing both roots and
its creation timestamp, and retires the preceding checkpoint exactly once. `isKnownCheckpoint`
requires a nonzero root pair from that one checkpoint and `createdAt <= asOf <= block.timestamp`.
A retired checkpoint also requires `asOf <= retiredAt` and
`block.timestamp < retiredAt + CHECKPOINT_RETIREMENT_WINDOW` (15 minutes). Checkpoints are not
evicted by a fixed-size history buffer: any number of unrelated writes cannot shorten this
window. Repeated root values receive new IDs; a proof's bound `asOf` prevents moving it to a
checkpoint created later. The deadline of the original ID never changes.

This deliberately permits revoked qualifications for at most 15 minutes after revocation.
During that window a claimant may still collect already mature unpaid periods; the window is
not a cap on the amount paid. The index keeps no per-tree root history: a superseded root is
known only through its paired checkpoint, so the pool never combines roots that never
coexisted.

Only the proxy may call the `on*` hooks. The index stores current tree nodes and exposes
`getMerkleProof`, `versionParents` and `getEndorsementMetadata`. Global reconstruction uses
`getLeafPage(treeId,start,limit)`, `getVersionPage`, `getEndorsementPage` and `getTrustedPage`,
with `versionMetadataCount` and `size(treeId)` defining their counts. All offsets are zero-based,
limits are 1–256, and an offset equal to the count returns an empty page. All pages and roots
must use one fixed block. Version pages retain every indexed version; endorsement/trust pages
retain their physical slots and keys after cancellation/removal, with inactive entries flagged.
Reverse slot keys are allocated only once; adding a version or a first slot now incurs extra
index storage writes, while later updates reuse them. By default, clients rebuild these global
current pages, authenticate the paired checkpoint, then apply unfiltered subsequent updates.
Optional chain mode reads selected family records and paths at one fixed block and recomputes
their leaves and paths locally. Parent openings remain available even when a parent record is
not registered. Both read modes retain root, checkpoint and block-anchor verification, and neither
fails over to the other. Proof preparation and submission recheck checkpoint acceptance, not equality
with the latest roots, while retaining block-reorganization and spent-nullifier checks.

The contract links the PoseidonT3–T6 libraries from `poseidon-solidity`. They are compiled without
`viaIR` (see `hardhat.config.mjs`); with it, PoseidonT6 exceeds the contract size limit.

## Shielded inheritance contracts

The pool protocol, note payload, money HPKE envelope and receive credentials all use version `1`. Clients accept only the current formats. The contract requires version `1` in public identity-budget envelopes. The money-note AAD domain is `DeepFamily:ShieldedNoteHPKE:v1`; receive fingerprints use `DeepFamily:ReceiveCredential:receive:v1` or `DeepFamily:ReceiveCredential:fund:v1`. These are exact cryptographic hash inputs. See [private letters and receive authorization](private-letters.md) for credential, presentation and recovery details.

Pool-specific hashes use `D = Poseidon3(1031, chainId, uint160(poolAddress))` and `S(purpose) = Poseidon3(1032, D, purpose)`. Purposes 1010, 1011, 1014–1017, 1019, 1021, 1026–1030 and 1033 use `S` for policy and note commitments, owner authorization, spend/period/enrollment/template-use nullifiers and allocation-key commitments. Donor memo recovery uses the same explicit chain/pool scope. Inputs, budget templates and claim markers cannot cross asset pools; identity, lineage and owner/view derivation remain independent of that scope. Circuit constraints are detailed in [Shielded inheritance circuits](zk-proofs.md#shielded-inheritance-circuits).

Recipients do not register payment keys on chain. Version-1 `dfrecv` credentials expose R, owner, viewing key, mode, counter and expiry to their holders while hiding the identity commitment. Fund `dffund` credentials additionally authenticate and disclose that identity to the payer. The two Circom issuers have distinct fixed verification keys and 8/9 public signals. Ordinary encoded packets are 385 bytes (629 Bech32m characters, formerly 657), with a one-byte `(version << 1) | keyMode` header. Their 32-byte diversifier contains the big-endian uint64 counter, big-endian uint64 expiry and 16 fresh random bytes; counter and expiry are reconstructed from the address instead of serialized twice. Fund packets are 401 bytes (655 characters), use the same packed one-byte header, and retain standalone counter and expiry fields. The former 402-byte ordinary and Fund layouts are not accepted. This is an encoding optimization: all issuer signals, circuits and verifiers remain unchanged, counter and expiry remain public to code holders, and the fixed R retains its correlation behavior. The random tail supplies 128 bits of fresh diversifier randomness, not a security-level guarantee for the complete protocol. Credential version 1 defines the packet format. The issuer uses the recipient’s identity suite as a private proof input bound into the identity commitment and requires it to be a nonzero uint32, as registration does. The packet and issuer public signals carry no separate identity-suite or independent-key derivation identifiers. Mode 0 constrains the owner secret to the identity-derived secret; mode 1 requires a nonzero owner secret different from it. The selected viewing key is authenticated, but its derivation and the independent root source are not proved; the wallet also refuses to issue a mode-1 credential that reuses the identity-derived viewing key. The holder checks the issuer proof locally; the operation presentation privately verifies it again on chain. Credentials must come through an authenticated recipient channel.

Receive credentials do not provide an identity-matching oracle. Ordinary `dfrecv` codes carry diversified Ristretto255 receive addresses; their two view-key limbs bind a domain-separated SHA-256 digest of the complete 64-byte address. Ordinary ownership is `Poseidon3(1013, ownerSecret, ownerNonce)`, where `ownerNonce` is the complete address digest reduced modulo the BN254 scalar field and must be nonzero. Fund `dffund` credentials keep `Poseidon2(1013, ownerSecret)`, the fixed 32-byte X25519 key and raw limbs. Ordinary owner commitments therefore change with each fresh address. Fixed R still correlates ordinary and Fund credentials; Fund owner commitments and viewing keys can also correlate Fund credentials, and anyone given a Fund credential can associate that same R with its identity. Incrementing the counter does not erase associations already learned. Generating a code creates no transaction.

A receive code does not prove that the identity already exists in DeepFamily. Every `fund` proves the recipient is a direct child with a current endorsement by a trusted source. Additional `fund` also proves membership of an existing budget bound to that heir, preserves its enrollment and start time, and does not consume or count its balance. A spent or zero-value budget can still be a read-only template.

The immutable, non-upgradeable `ShieldedPoolFactory` registers native currency and a DEEP ERC-20 pool at deployment. Anyone may create another canonical ERC-20 pool without DEEP protocol fees or staking. Each pool has separate note trees and liabilities. ERC-20 entry/exit verifies exact sender and recipient balance deltas and requires collateral of at least `totalShielded`; native deposits require exact value and native exits revert on failed calls. The factory and pools have no administrator, pause, treasury, surplus withdrawal or governance entrypoint. Registration and token import do not certify token behavior; unsupported behavior remains a risk limited to that token's pool.

`ShieldedErc20Pool` and `ShieldedNativePool` each hold one asset using `ShieldedPoolCore` and a global sequence of note commitments in 32-level shards. Its five actions are `shield`, `fund`, `claim`, `privateTransfer` and `unshield`; each appends two fixed-size envelopes and commitments. The two envelopes must differ: each note is recovered from its own envelope, and the circuits bind each output only to its own envelope hash, so the pool rejects a shared envelope. Spends must use a root recorded after a complete action; the root emitted with an action's first output is never accepted, because in a new shard it equals that output's commitment. Public and private addressing share `shield → donor VALUE → fund → child BUDGET → claim → child VALUE`. Funding always spends donor VALUE; it does not directly transfer ordinary-wallet tokens. Only `shield` increases `totalShielded` and custody, and only `unshield` decreases them. Internal funding, claims and transfers conserve both. The lineage trees remain 64 levels deep.

Private funding verifies the disclosed Fund credential in the client and atomically verifies its private receive presentation with the business proof on chain. Public addressing needs only the selected registered personHash and publishes the identity-budget recovery fields. All funding checks lineage eligibility. Initial funding also enforces enrollment uniqueness. Public funding reveals identities and terms.

Rules are private parameters. Policy commitment P binds the parent identity/version, rate, positive uint32 periodDays, random policy salt and allocation-key commitment. The parent identity/version only determines which direct children qualify; the donor need not be that parent, and the proof does not authorize the donor on the parent's behalf; enrollment commitment E binds P, the child, eligibility start and enrollment salt. `fundMode = 0` consumes donor VALUE plus a unique policy/heir enrollment tag and fixes `eligibleFrom = asOf + 7200`. `fundMode = 1` consumes new donor VALUE plus a randomized read-use tag, proves the historical budget template's membership, and preserves P/E and terms without consuming or counting the template balance. A spent or zero-value template remains usable.

`budgetKind` is independent of `fundMode`: 0 is a private owner-bound budget, 1 is a public identity-bound budget. Legal `(budgetKind,keyMode)` pairs are `(1,0)`, `(0,0)` and `(0,1)`. A public budget needs no recipient interaction, so its claim authority is exactly the heir’s identity secret: anyone who knows the heir’s identity details and passphrase, including whoever registered the heir or the heir’s children, can claim it. For an empty-passphrase (public-tree) identity that is everyone. The contract cannot observe the passphrase, and the reference wallet does not check it before funding. Identity-credential funding still needs a Fund credential, which the wallet issues only for a nonempty passphrase; a public budget needs none. Every private initial funding and refill requires a currently valid Fund credential. The proof binds its identity, owner, mode and viewing key to the actual new budget and historical template. A refill preserves binding kind, P/E, terms, key mode and complete original receiving keys; an expired or revoked code may be replaced by a matching current credential.

The interface uses the following names. The recovered budget summary's `bindingKind` matches the funding action's `budgetKind`:

| Interface label | `budgetKind` | `bindingKind` | `keyMode` |
| --- | --- | --- | --- |
| Public budget | 1 | 1 | 0 |
| Private (identity credentials) | 0 | 0 | 0 |
| Private (independent key) | 0 | 0 | 1 |

Both private entries use the same owner-bound BUDGET format and HPKE encryption. Their difference is key derivation and authorization: mode 0 reconstructs its keys from the complete identity credentials, while mode 1 uses separate Spend/View branches derived from the independent key root and requires their owner secret in addition to the identity proof. Both still require identity credentials and lineage eligibility from one accepted checkpoint to claim.

Every VALUE output uses `Poseidon3(1013, ownerSecret, noteNonce)` for ownership. Self deposits, donor change, claim payouts and other own outputs choose fresh nonces; an external receive-code transfer uses its authenticated address-derived nonce. Recovery verifies each owner with the restored root secret and decrypted note nonce. This reuses the existing nonce field, preserving note and donor memo lengths. The nullifier continues to bind the root secret and complete note commitment.

Private kind-2 payloads are 284 bytes, including keyMode and the Fund/Claim origin byte. Owner authorization is `Poseidon5(S(1033),owner,keyMode,viewKeyLo,viewKeyHi)`. Fund and Claim budget outputs use distinct scoped domains 202610210301 and 202610210302; this authenticates which action produced each budget. Identity kind 5 retains its 218-byte terms/identity payload and implicit mode 0, padded to 512 bytes for public delivery. The Fund proof authenticates all ten public recovery fields. Public packets contain no private salts or allocation key.

Donor change memos encrypt a budget copy and, for identity budgets, its private `ruleOpening`. Initial funding also backs up `allocationKey`, checked against its commitment on recovery. That key never enters a child budget or public packet. Historical memos remain recoverable after their VALUE is spent, but recovery accepts templates only at an authenticated Fund output boundary. Identity-budget memos use 400/432-byte payloads without/with allocation key; private memos use 428/460 bytes, including the original recipient viewing key. All fit the fixed 512-byte HPKE envelope. Identity memos omit the redundant policy commitment, reconstruct it from the encrypted opening and verify enrollment.

`claim` consumes one budget note and proves checkpoint-bound lineage, identity-secret knowledge, the budget's owner-secret authorization, conservation and 1–3 distinct unpaid mature periods. Each claim uses only that note's available balance; separate notes are claimed in separate transactions. Private notes retain their rule-opening checks; public notes require no private salts and strictly derive their owner from the identity secret. Mode-1 notes additionally require their independent owner secret, with no identity fallback. A remainder retains the original binding and key mode; its encryption does not convert a public identity-bound note into an owner-bound note. Payout VALUE is bound to the same authorized root spending secret through `Poseidon3(1013, ownerSecret, payoutNonce)` and has no persistent keyMode. Both outputs are encrypted to the claimant. Each real period nullifier binds the heir’s derived secret and identity commitment to the pool, policy and period index. Refills and key-mode changes preserve this marker. Different identities can claim independently even if they reuse a derived secret. A funder who knows the heir’s identity commitment, derived secret and P can precompute real period nullifiers and associate claims with periods even without a mode-1 spending root.

Each budget fixes a positive integer number of days per period at initial funding; additional funding preserves it. Period k (starting at zero) matures at `eligibleFrom + (k + 1) * periodDays * 86400`. One day is 86400 seconds; 30 and 365 days do not mean calendar months or years. The claim circuit bounds period indices to uint64 and periodDays to uint32, then compares maturity with 113 bits to prevent finite-field wraparound. Claims remain limited to 3 periods per proof; overdue periods do not expire. Because `asOf` is uint64 and all budgets of one heir under one policy share the period index sequence, at most `floor((2^64 - 1 - eligibleFrom) / (periodDays * 86400))` of their periods can ever mature. Fund enforces this bound for its new periods plus a refill template's remaining periods, exactly for an initial funding; claimed periods and other refills are not visible to a refill. The wallet applies the same rule before any consolidation. Changing periodDays creates another policy rather than changing an existing clock.

Claim has one input slot, with no second-budget witness or placeholder input nullifier. `privateTransfer` and `unshield` default to a single-input circuit; the `_4` variants support one to four real inputs and are selected when two or more are needed. Real VALUE inputs must have positive uint128 amounts and share one root spending secret, chain and pool; each owner is `Poseidon3(1013, ownerSecret, noteNonce)`, so diversified owner commitments may differ; VALUE carries no permanent budget keyMode. Four-slot enabled inputs are contiguous, disabled openings are zero, and their public roots repeat the first. Placeholder nullifiers are distinct by slot; real spend nullifiers depend on the owner secret and note commitment. Input sums are bounded to 130 bits and each individual input and output to uint128; withdrawal has one change and a zero dummy.

Initial funding, continuation funding and claims each require a fresh `asOf` and a `lineageCheckpointId` identifying the same endorsement and trust roots as the proof. The index timestamps each endorsement at the block that writes its leaf. The pool accepts a checkpoint only when `createdAt <= asOf`, so membership in its endorsement root implies `writtenAt <= createdAt <= asOf`. The proof binds both roots and `asOf` as public signals and the endorsement's `writtenAt` inside its leaf. Other actions use a zero checkpoint ID. The two-hour proof lifetime and initial eligibility delay remain separate from the 15-minute checkpoint retirement window. Encrypted-output correctness is not proved by binding its ciphertext hash.

The pool's eight generated business verifiers and DeepFamily share the seven-purpose Groth16VerifierAdapter. Its pool-verifier constructor array is `[shield, fund, claim, privateTransfer, unshield, claim32, privateTransfer4, unshield4]`. Transfer and unshield route directly to the single-input verifier for 10 public signals and the four-input verifier for 16; there is no extra verifier attempt. The Claim32 route requires the standard Claim verifier as its fallback. Both claim keys open the same fourteen public signals and consume one budget note for at most three periods. The adapter first tries Claim32, then standard Claim, using the same proof purpose and 256-byte payload. A standard Claim proof incurs the additional lightweight verifier attempt. Receive presentations use a separate immutable action router: action 3 selects the fixed Fund issuer, action 4 selects the receive issuer. Every canonical pool and the private-letter archive shares the same IdentityAuthorizationState.

Pool constructors require `supportsShieldedPool()`, which checks that all eight
verification routes are configured. The factory creates its DEEP pool during
construction with the same adapter as the native pool, so the check covers both.

The authorization state now retains the current compressed SMT nodes and `authorizationCounter`
per alias, with `getCounterProof(alias)` returning a member/non-member path at the selected block.
A counter update reuses existing node IDs and updates only its path. New aliases allocate the
necessary leaves and branches; previous hash versions are not appended as new nodes on every update.
The contract links PoseidonT3 and PoseidonT4, pinned throughout deployment and runtime evidence.

`incrementCounter(authorizationNullifier, aliasR, oldCounter, newCounter, proof)` accepts a
counter authorization with six public signals, in order:
`[authNullifier, chainId, consumer, aliasR, oldCounter, newCounter]`. The verifier proves knowledge
of the original identity secret, derives the canonical alias, binds the actual chain and state
contract, and constrains an exact uint64 increment. No tree roots or paths enter this proof.
The contract checks the live alias counter, rejects reused authorization, and atomically computes
the updated root from its stored nodes. `CounterIncremented` emits the actual prior and resulting
roots. Different aliases can prepare updates concurrently; a conflicting update to the same alias
still fails. Checkpoint creation/retirement and the 15-minute acceptance window remain in force.

`prepareShieldedIdentityCounterAuthorization` is the only owner-proof preparation API. The old
global-tree transition APIs have been removed, and the authorization circuit, development keys,
verification key and Solidity verifier have been regenerated for the six-signal statement. The
unpublished protocol retains no old authorization ABI. Dictionary reads and receive presentations
still support complete paths through depth 64. Inserting distinct aliases with identical low
64 bits is a separate capacity boundary and reverts without changing state.

The global snapshot API exposes `getStateSnapshotHeader()` (format version 1, root node ID,
node count, root and checkpoint ID) and `getNodePage(startId,limit)` (current node hash, key,
counter, left ID and right ID). Node IDs start at 1, page limits are 1–256, and `nodeCount + 1`
returns an empty page. These views reuse existing nodes and add no authorization write storage.
The frontend defaults to downloading all current nodes at one block, validating the complete
canonical graph and persisting it locally. Subsequent `CounterIncremented` updates are processed
without alias filters; witness paths are read from local nodes and checked against the chain root. Users can explicitly
select direct paths; these calls expose the queried alias to their RPC operator. Both modes read
the same state and preserve counter/revocation rules. Switching read modes does not change write
gas or reset counters. The project is unpublished, so this selection requires no live-state
migration. Chain checkpoint/nullifier history still grows with updates; this change alone does
not establish an unlimited write capacity or low transaction fees.


| Action            | Purpose | Signals | Public inputs, in order                                                                                                                                                                   |
| ----------------- | ------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shield`          | 2       | 7       | chainId, pool, outputCommitments[2], ciphertextHashes[2], amount                                                                                                                          |
| `fund`            | 3       | 26      | chainId, pool, fundMode, budgetKind, publicBudget[10], inputRoots[2], inputNullifiers[2], outputCommitments[2], ciphertextHashes[2], endorsementRoot, trustedRoot, asOf, receiveBinding |
| `claim`           | 4       | 14      | chainId, pool, inputRoots[1], inputNullifiers[1], periodNullifiers[3], outputCommitments[2], ciphertextHashes[2], endorsementRoot, trustedRoot, asOf                   |
| `privateTransfer` | 5       | 10 / 16 | chainId, pool, inputRoots[1/4], inputNullifiers[1/4], outputCommitments[2], ciphertextHashes[2], receiveBindings[2] |
| `unshield`        | 6       | 10 / 16 | chainId, pool, inputRoots[1/4], inputNullifiers[1/4], outputCommitments[2], ciphertextHashes[2], amount, recipient                                                                  |

`ActionData.inputShardIds` is transaction routing metadata, not a circuit input. The pool validates each `(shardId, root)` against its known-root registry before proof verification, and includes all input shard IDs in `receiveActionHash`. The `ActionExecuted` event records the first two input shard IDs. For a single input, both fields repeat the same ID. Read the pool call’s `ActionData.inputShardIds` for the complete list of slots. Business proofs authenticate the supplied roots, note openings and nullifiers. Disabled VALUE slots retain their circuit-enforced repeated root and zero private openings; the client also repeats the first shard ID as a transaction encoding convention.

`publicBudget` follows the ten identity-payload fields, ending with periodDays; private funding supplies ten zeros. `ActionData.fundMode` and `budgetKind` apply only to fund and must be zero for other actions. The three input arrays have matching lengths: one slot for claim, two slots for shield/fund, and one or four for transfer/unshield. The VALUE array width selects its matching verifier. Initial fund repeats its first shard/root in both data slots; disabled transfer/unshield slots repeat slot zero and use distinct secret-bound placeholder nullifiers. Both funding modes bind the endorsement root, trust root and `asOf` to an accepted lineage checkpoint. Contract and protocol-core signal layouts must match the generated circuits exactly.

The shared business-action layout lives in `packages/protocol-core/shielded-signal-layout.js`
as one ordered sequence of field segments with their applicable actions.
The internal `scripts/generate-shielded-signal-layout.mjs` generator produces the Solidity
signal-length constants and the pool's public-signal construction from that layout;
the pool constructs common fields once and adds action-specific fields conditionally.
Protocol-core derives each action's fields from the same definition. The existing `zk:check` command runs its `--check`
mode for the complete bundle and shielded selections to reject stale generated code and
mismatched public-input declarations in all eight business circuits.
Layout changes still require circuit artifact regeneration and the existing real-proof checks.
See [Contract security checks](contract-security-checks.md) for static analysis and reproducible
asset-pool state tests.

Secret-derived nullifiers and hidden input commitments prevent a direct public note reference on claim, transfer and exit. They do not guarantee absolute unlinkability: fee-wallet reuse, known budget terms, public activity, timing and small candidate sets can still correlate actions. Public facts remain disclosed. Recovery replays unfiltered pool events and validates envelopes or decrypts them locally, without identity-specific private-note queries.

`ShieldedPoolFactory.poolCount` includes native and DEEP at construction and increments only when a new token pool is created; reusing a pool does not change it. Each pool's `nullifierCount` includes all emitted real, placeholder and period nullifiers. Recovery compares these public counts and note-tree state with unfiltered logs at one anchor block before treating a scan as complete.

Localhost, testnet acceptance and guarded Mainnet release use the same integrated wiring: eight business verifiers, the shared adapter, owner-update verifier/adapter, authorization state, fixed receive/Fund presentation verifiers, their money router, canonical pools/factory, and PrivateLetterArchive. The shared manifests pin all fifteen Circom artifact sets, including thirteen shielded sets. One explicit `zk:setup` generates the final keys and ceremony evidence shared by development, CI and release; daily builds, downloads and checks reuse them. Current checked-in keys remain development-only and unattested until that setup and review. Production release retains its other reviewed-artifact and evidence requirements.

## ZK Verifier Contracts

### PersonCommitmentVerifier.sol

**Purpose**: Validates person identity commitments and optional parent commitments for `addPersonVersion()`
**Public Signals**: 4 values (`identityCommitment`, `fatherIdentityCommitment`,
`motherIdentityCommitment`, `submitterAndSelfSuiteId`)
**Verification**: Groth16 proof with circuit `person_commitment.circom`

### MintDisclosureVerifier.sol

The generated verifier checks the [seven public signals](zk-proofs.md#seven-public-signals)
for `mintPersonVersionNFT()` in the order defined by `mint_disclosure.circom`. The ABI
selector for the mint entrypoint with the two-value commitments tuple is `0xfadf80ce`.

### Shielded action verifiers

The pool uses five action routes with eight verifier targets and 7 to 26 public signals, as listed above. They receive encoding-1, 256-byte ABC proof payloads through the same `Groth16VerifierAdapter` used for identity and disclosure. The single `zk:setup` command generates `contracts/verifiers/Shielded*Verifier.sol` for all five pool routes. It also synchronizes the matching browser assets, including the receive-credential proving and verification keys, to `frontend/public/zk/shielded/` alongside the identity/disclosure workflow.

The person and disclosure verifiers are generated from their Circom circuits by snarkjs. DeepFamily selects them through the permanent `(purpose,circuitId)` route and an `IProofVerifierAdapter`. Encoding ID `1`
requires a 256-byte ABI encoding of Groth16 `a/b/c`, and the adapter forwards to the typed verifier:

```solidity
// PersonCommitmentVerifier (4 public signals)
function verifyProof(
  uint256[2] calldata a,
  uint256[2][2] calldata b,
  uint256[2] calldata c,
  uint256[4] calldata publicSignals
) external view returns (bool);

// MintDisclosureVerifier (7 public signals)
function verifyProof(
  uint256[2] calldata a,
  uint256[2][2] calldata b,
  uint256[2] calldata c,
  uint256[7] calldata publicSignals
) external view returns (bool);
```

## Contract Security Summary

### Comprehensive Error Handling

All contracts implement extensive custom error types for precise debugging:

**DeepFamily.sol Errors** (50+ types):

```solidity
// Input validation errors
error InvalidPersonHash();
error InvalidVersionIndex();
// FamilyLogicLib validation
error InvalidDisclosure();
error InvalidBirthCutoff();
error InvalidNickname();
error InvalidAvatar();
error InvalidAvatarData();
error InvalidZKProof();

// Business logic errors
error DuplicateVersion();
error MustEndorseVersionFirst();
error InvalidEndorsementToken();

// Access control errors
error MustBeNFTHolder();
error StoryAlreadySealed();
error TokenContractNotSet();
```

### Security Patterns

- **Reentrancy Guards**: External value transfers protected via OpenZeppelin `ReentrancyGuardTransient` (EIP-1153 transient storage; proxy-safe, no initializer)
- **Upgradeability**: `DeepFamily` is a UUPS proxy; upgrades are gated by `_authorizeUpgrade` (timelock-owned) and storage-layout safety checks (see [Upgradeability & Governance (UUPS)](#upgradeability--governance-uups))
- **Input Validation**: Comprehensive parameter checking with custom constraints
- **Access Control**: Role-based permissions with explicit error types
- **Immutability Controls**: Sealed stories and initialized contracts prevent further modification
- **Domain Separation**: domain constants in Poseidon inputs (1000–1003 for identity and relation
  proofs, 1007–1009 for the lineage index) + Keccak wrapping for
  `personHash` and a distinct Keccak domain for `versionHash`

### Gas Optimization Features

- **Struct Packing**: Optimized storage layout (`address` + `uint96` timestamp in single slot)
- **Paginated Queries**: All list functions support efficient pagination with `MAX_QUERY_PAGE_SIZE`
- **Event-Driven Architecture**: Frontend synchronization via indexed blockchain events
- **Field-Native Public Signals**: Current ZK flows expose full field-element commitments instead of limb pairs
- **Batch-Ready Design**: Functions designed for future batch operation implementations
