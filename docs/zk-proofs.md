# Zero-Knowledge Proofs in DeepFamily

## Overview

DeepFamily has two frozen proof purposes:

| Purpose ordinal | Purpose             | Circuit source                                | Contract entrypoint    |
| --------------: | ------------------- | --------------------------------------------- | ---------------------- |
|             `0` | `PersonRelation`    | `circuits/identity/person_commitment.circom`  | `addPersonVersion`     |
|             `1` | `MintDisclosure`    | `circuits/identity/mint_disclosure.circom`    | `mintPersonVersionNFT` |

The purpose is fixed by the entrypoint; callers do not supply it. A caller supplies a `circuitId`
inside `ProofEnvelope`, and the contract resolves exactly
`verifierRegistry[purpose][circuitId]`. The contract keeps registered routes available. Deploy the
relationship-version contract with the matching four-signal PersonRelation verifier and
seven-signal MintDisclosure verifier.

The current development manifest assigns circuit ID `1` independently to both purposes. The same
numeric ID may be used under different purposes because the full key is `(purpose,circuitId)`.

The shielded inheritance pool uses a separate set of action circuits. Version-1 receive credentials authenticate identity authorization counters and expiry through private presentation proofs. Fund and private transfers verify the presentation and business proof atomically; private letters use the same authorization state. These proofs do not use the DeepFamily `ProofEnvelope` route. See [private letters and receive authorization](private-letters.md) for the full flow and shared artifact workflow.

## Identity and Commitment Architecture

### Canonical identity

Full names and passphrases for person identities and independent asset-key credentials use
**trim-only** preparation:

- require a string containing valid Unicode scalar values; isolated UTF-16 surrogates are rejected;
- remove only leading and trailing characters in the explicitly frozen Unicode 17.0.0
  `White_Space` set;
- preserve every remaining code point exactly, including internal whitespace, controls, case,
  fullwidth forms, combining sequences, and otherwise invisible characters;
- require the prepared full name to be nonempty and at most 256 UTF-8 bytes. An empty prepared
  identity passphrase is valid and still executes the complete Argon2id derivation.
  Independent asset-key credentials require a nonempty prepared passphrase.

There is no NFC/NFKC normalization, compatibility folding, non-ASCII space mapping, whitespace
collapse, or PRECIS/contextual restriction on any of these inputs. For example, `Ａ` and `A`,
`é` and `e` followed by U+0301, and internal single/double spaces remain distinct. An all-whitespace
passphrase becomes the empty public-tree passphrase.

The exact edge-whitespace set is:

```text
U+0009..U+000D U+0020 U+0085 U+00A0 U+1680 U+2000..U+200A
U+2028 U+2029 U+202F U+205F U+3000
```

U+FEFF (BOM), U+200B (zero-width space), and U+180E are outside this set and remain part of the
input even at the edges. The implementation uses this explicit set rather than host `trim()`,
regular-expression whitespace tables, or browser/Node ICU normalization.

The release manifest records this same trim-only preparation for identity suites and
`independentKeyCredentials`. Independent asset keys keep their separate KDF domains and field
encoding, but use the shared name/passphrase preparation functions. See
[independent keys and recovery](frontend.md#independent-keys-backup-and-recovery).

`npm run test:protocol` verifies the generated Unicode normalization and PRECIS utility tables
against hash-pinned official UCD sources and executes the protocol tests. Normalization utilities
support passphrase strength analysis; these tables are not used to rewrite or restrict identity and independent-key inputs. `npm test` includes these checks; the utility table checks require
access to the official downloads.
Identity suite 1 derives its 16-byte deterministic salt from the suite ID, canonical name, and
packed birth/gender field.

### Domains and derivations

```text
DOMAIN_SUITE              = 1000
DOMAIN_NAME_SECRET        = 1001
DOMAIN_IDENTITY           = 1002
DOMAIN_DISCLOSURE         = 1003

namePrehash = keccak256(
  UTF8("deepfamily:name-prehash:v1") || UTF8(canonicalFullName)
)
nameField = uint256(namePrehash) mod BN254_SCALAR_FIELD

suiteCommitment = Poseidon4(DOMAIN_SUITE, identitySuiteId, 0, 0)

nameSecretCommitment = Poseidon4(
  DOMAIN_NAME_SECRET,
  nameField,
  derivedSecretField,
  suiteCommitment
)

packedBirthGenderField =
  (birthYear << 25) |
  (birthMonth << 17) |
  (birthDay << 9) |
  (gender << 1) |
  isBirthBC

identityCommitment = Poseidon4(
  DOMAIN_IDENTITY,
  nameSecretCommitment,
  packedBirthGenderField,
  suiteCommitment
)

personHash = keccak256(bytes32(identityCommitment))
```

The bit layout is non-overlapping: `birthYear[25..40]`, `birthMonth[17..24]`,
`birthDay[9..16]`, `gender[1..8]`, and `isBirthBC[0]`.

## PersonRelation Circuit

### Statement

The circuit proves the current person's identity commitment, the optional father and mother
identity commitments, and the submitter/self-suite binding. `circuitId` selects the verifier for the
whole statement.

### Private inputs

Each role has its own identity inputs:

```text
nameField, derivedSecretField,
isBirthBC, birthYear, birthMonth, birthDay, gender,
roleSuiteId
```

The self role uses `selfSuiteId`; father and mother use `fatherSuiteId` and `motherSuiteId`.
Private booleans `hasFather` and `hasMother` indicate which parents were supplied. All identity
inputs and the suite ID of an absent parent must be zero. A present parent's suite ID, derived
secret and resulting identity commitment must be nonzero.
Both parents can subsequently register using the same identity opening.
The current person must supply a nonzero `derivedSecretField` to register.

The circuit constrains:

- every role suite ID to 32 bits;
- `selfSuiteId` to nonzero;
- `submitter` to 160 bits;
- identity birth/gender fields to their declared widths and month to at most 12;
- `hasFather` and `hasMother` to boolean values.

### Public signals

The order is a frozen entrypoint ABI:

```text
[
  identityCommitment,
  fatherIdentityCommitment,
  motherIdentityCommitment,
  submitterAndSelfSuiteId,
]
```

The fourth signal is exactly:

```text
submitterAndSelfSuiteId = uint160(submitter) + uint32(selfSuiteId) * 2^160
```

It is at most 192 bits and therefore has no BN254 field-reduction ambiguity. `DeepFamily` compares
the low 160 bits to `msg.sender`, requires a nonzero suite in the next 32 bits and rejects higher bits. The lineage index saves the suite for the version.

### Contract flow

```solidity
addPersonVersion(proof, publicSignals, fatherVersionIndex, motherVersionIndex)
```

The contract validates parent references and rejects a duplicate
`keccak256(abi.encode(VERSION_HASH_DOMAIN, personHash, fatherHash, fatherVersionIndex, motherHash, motherVersionIndex))`.
It assigns a version and indexes the commitments and identity suite atomically.

## MintDisclosure Circuit

### Statement and inputs

The mint client locally derives the secret from the original identity and passphrase.
The proof demonstrates knowledge of the registered name field, packed date and gender,
suite and derived secret. It checks the age rule and selects the identity fields requested
for this NFT. The contract constructs the expected public signals from the actual mint
transaction and verifies the proof before writing a profile or deploying an avatar segment. If the name is disclosed, the contract hashes its exact UTF-8 bytes. Neither
the textual passphrase nor the Argon2id computation appears in the circuit.

| Circuit input | Constraint and role |
| --- | --- |
| `nameField` | Name prehash field as used at registration |
| `derivedSecretField` | Nonzero private field element derived locally |
| `packedBirthGenderField` | Canonical private registration packing, decomposed and checked by `IdentityCommitmentCore` |
| `selfSuiteId` | Nonzero uint32, read from `DeepFamilyLineageIndex.versionParents` |
| `minterAddress` | uint160, exposed as `minter` and checked against `msg.sender` |
| `disclosureMask` | uint10 selection, checked against the submitted public profile |
| `birthCutoff` | uint32 in YYYYMMDD form, limited by the contract's UTC block date minus 18 years |
| `mintContext` | Field digest computed from the chain, deployment, version and public payload |

The circuit accepts BCE or an unknown birth year under the historical-record exceptions. For
a known CE year it checks `year * 10000 + month * 100 + (month == 0 ? 0 : day) <= birthCutoff`
before masking the date. A birth month or day of zero preserves the existing partial-date
policy. This proves eligibility under the protocol rules. It does not certify real-world age.
A proof made before UTC midnight can still be submitted later because an earlier cutoff cannot
make a younger person eligible.

Registration validates the private birth dates of the person and both parents.
Minting checks the private birth date again even if no identity fields are public.
The calendar is proleptic Gregorian with 1 BCE as astronomical year 0. Zero date
components mean unknown. February 29 requires a leap year when the year is known,
and February 30 is invalid even if the year is unknown.

### Field projection and binding

Bits 0–4 select the registered name, gender, year with era, month and day. Bits 5–9 select
the public birthplace, death year with era, death month, death day and death place. All other
bits are forbidden. A hidden string is empty, a hidden number is zero and a hidden era flag is
false. The mask distinguishes an omitted field from a disclosed unknown value.

### Seven public signals

The order below is shared by Circom, the Groth16 adapter, the proof clients and the release
manifest. Only the two commitments cross the mint ABI as `MintCommitments`. The contract
derives the other five signals from the transaction.

| Index | Signal | Bits | Expected value |
| ---: | --- | ---: | --- |
| 0 | `identityCommitment` | 254 | Commitment whose derived person hash identifies the registered version |
| 1 | `packedDisclosureParams` | 58 | Domain in bits 0–15, mask in 16–25, birth cutoff in 26–57 |
| 2 | `disclosedNameField` | 254 | Registration prehash of the submitted name when bit 0 is set, otherwise zero |
| 3 | `packedDisclosedBirthGender` | 41 | Gender, date and era with registration bit positions preserved and hidden bits cleared |
| 4 | `mintContextField` | 254 | Digest of this deployment, version and public content reduced into the scalar field |
| 5 | `minter` | 160 | Transaction caller (`msg.sender`) |
| 6 | `suiteCommitment` | 254 | Commitment to the identity suite used to recompute the registered identity |

```text
packedDisclosureParams = 1003 + (disclosureMask << 16) + (birthCutoff << 26)
packedDisclosedBirthGender = (publicYear << 25) + (publicMonth << 17)
                           + (publicDay << 9) + (publicGender << 1) + publicBC
mintContextField = uint256(keccak256(abi.encode(
  chainId, proxyAddress, versionIndex,
  keccak256(abi.encode(profile)), keccak256(avatar), keccak256(storyPayload)
))) mod BN254_SCALAR_FIELD
```

For mask 6 and a person born in 1990 with gender 1, the disclosed name field is zero
and the packed value is `(1990 << 25) + 2`. The circuit extracts both values from the
same inputs used for `identityCommitment`. A proof made with the correct private identity
and a context containing a substituted year cannot verify against the year in that profile.

The client and contract use the ABI encoding of `NFTTypes.MintProfile` for the context.
The contract uses the supplied biography digest and the archive checks it against the
actual bytes in the same transaction. The circuit includes a nonlinear constraint on the
context so a changed digest invalidates the proof. This binds the nickname, avatar,
supplement and biography to the mint. Their real-world accuracy remains self-reported.

The contract checks endorsement on each submission. The same wallet can reuse a proof
for identical inputs, including after other mints. The identity commitment still links
the token to the public family graph. Other tokens, text and images may reveal identifying
details. The cumulative mask records only the five registration fields as a disclosure
warning. Each token renders its own profile. Weak passphrases remain susceptible to
offline guessing.

Run `npm run zk:check -- --circuit disclosure` to prove the fixture and exercise the hidden
age gate, bit bounds and projections. The stand-alone `generate-mint-disclosure-proof`
task requires `--fullname`, `--derivedsecretfield`, `--mintcontext` and `--birthcutoff`.
Its `--disclosuremask` defaults to zero. Use only synthetic fixtures on the command line,
since shells may retain the arguments. The task writes only proofs and public signals.

## Shielded inheritance circuits

The pool protocol, note payload, money HPKE envelope, receive credentials and private-letter envelope all use version 1. Each format has its own purpose and cryptographic domain. Exact layouts and operation authorization are specified in [Shielded inheritance contracts](contracts.md#shielded-inheritance-contracts) and [private letters](private-letters.md).

`shielded_receive_credential.circom` and `shielded_fund_receive_credential.circom` authenticate the canonical identity and R from the original identity secrets, counter, expiry, owner, viewing-key limbs, mode and credential version with 8/9 public signals. Credential version 1 defines the packet format. The issuer takes the recipient's identity suite as a private input bound into the identity commitment and requires the nonzero uint32 range that registration enforces. Mode 0 fixes the spending secret to the identity-derived one; mode 1 requires a different nonzero secret but does not prove its root source. Neither the encoding nor the public proof inputs carry a suite or independent-key derivation identifier. Ordinary payloads are 385 bytes (629 Bech32m characters, formerly 657), while Fund payloads are 401 bytes (655 characters). Both encodings pack version and mode into `(version << 1) | keyMode`; ordinary encoding places the big-endian uint64 counter and expiry before 16 fresh random bytes in the address diversifier. Decoding restores the same eight issuer inputs; the circuits, proving keys and verifiers do not change for this wire optimization. The former 402-byte ordinary and Fund layouts are rejected. Counter and expiry remain readable to code holders, and the 128 bits of fresh diversifier randomness do not establish an overall protocol security level. Only the Fund credential publishes identity to its holder. Ordinary receive statements bind digest limbs of the complete 64-byte diversified address and constrain `owner = Poseidon3(1013, ownerSecret, (viewKeyLo + 2^128 * viewKeyHi) mod Fr)` with a nonzero nonce. Fund statements retain the fixed `Poseidon2(1013, ownerSecret)` owner and raw X25519 key limbs. The stable authorization alias still links ordinary codes and Fund credentials. The fixed issuer keys differ. `shielded_identity_counter_update.circom` proves owner authority for an exact counter increment with six public signals: `[authNullifier, chainId, consumer, aliasR, oldCounter, newCounter]`. It has no SMT, root or path inputs; the state contract checks the live counter and computes the actual dictionary update. `prepareShieldedIdentityCounterAuthorization` is the sole owner-proof preparation API; the old global-tree transition APIs are removed. Its development proving key, verification key and Solidity verifier have been regenerated for this statement. The two `shielded_*_receive_presentation.circom` circuits check current counter membership/nonmembership, that the credential is unexpired at `asOf`, and operation context. For money actions the message ID is the output slot: Fund presentations require slot 0, the budget, and transfers slot 0 or 1. The expiry stays among the hidden credential fields: the public operation carries only `deadline = asOf + 15 minutes`, which the pool or archive checks against the execution block. LinkG16 links the issuer and presentation proofs over the same 8 or 9 hidden credential fields and rerandomizes them before submission. No circuit recursively verifies another proof or evaluates pairing arithmetic. Identity preimages, canonical alias derivation and key ownership remain constrained by the issuer.

Authorization reads, presentations and on-chain counter updates support full depth-64 paths. An owner authorization does not depend on that depth. Distinct authorization aliases with identical low 64 bits still exceed the dictionary's path capacity; insertion rejects without changing the current state. This capacity boundary is separate from the removed update-proof depth restriction.

Eight business circuits cover shield, fund, claim (32- and 64-level variants), and privateTransfer/unshield (one- and four-input variants). Fund appends one randomized receive commitment for the budget recipient, giving 26 public signals. PrivateTransfer appends one for each of its two outputs and uses 10 or 16 public signals. Claim uses 14. Each required receipt is checked atomically by the pool against the same commitment. Zero commitments are permitted only for circuit-proven own outputs (or public identity funding). The shielded Circom catalog has thirteen sets: eight circuits for five business actions, two credential issuers, two presentations and the owner update. With the two identity/disclosure circuits, the complete catalog has fifteen circuits.

The presentation's credential fields are public inputs only to the local Groth16 prover. The linked transport hides them; raw presentation proofs and their common input prefix must never be submitted on chain. Fixed Solidity verifiers bind both verification keys and the shared hidden inputs. `linkKeys` in the shielded manifest pins `shielded/receive-link-keys.json`, the verifier base and both generated verifiers. First use requires no recipient registration or transaction; creation and payment read the latest chain authorization state.

Artifact and production ceremony checks independently reconstruct the linker bundle and both fixed verifiers from private zkey snapshots, including public verification-key export and gamma/delta validation, then compare the generated files byte for byte. They recheck the original inputs and snapshots before accepting the result. The synchronous runtime inspector checks manifest consistency only; it does not provide this independent derivation evidence.

Before preparing consolidation spends, the asset Worker checks the final receive code's operation, expiry and current authorization counter against an authenticated state witness. It refreshes those checks before proving each step and again after a consolidation proof, while final payments retain their receive presentation checks. Authorization reads keep the user's selected local replay or chain mode. Revocation or expiry can still occur between the last check and transaction inclusion.

Each pool action computes `D = Poseidon3(1031, chainId, uint160(poolAddress))` once through `ShieldedPoolDomain`, including nonzero uint64/uint160 checks. Pool-specific hashes use `S(purpose) = Poseidon3(1032, D, purpose)` for purposes 1010, 1011, 1014–1017, 1019, 1021, 1026–1030 and 1033. Commitments, owner authorization, spend/period/enrollment/template-use nullifiers and allocation-key commitments require the same explicit scope as donor memo recovery. Notes, budget templates and claim markers cannot cross asset pools; identity, lineage and owner/view derivation remain independent of the scope.

Fund reuses its donor's constrained VALUE tag for change. Fund and claim compute the private/identity budget tags once per action; each budget component selects the tag and owner/terms field using its constrained boolean binding kind. This adds no public signals and keeps claim's binding selectors private. Purpose tags retain the same hash formulas.

VALUE ownership is `Poseidon3(1013, rootOwnerSecret, noteNonce)`, while BUDGET ownership remains `Poseidon2(1013, rootOwnerSecret)`. Every real VALUE input recomputes its owner using its authenticated nonce. Multi-input proofs require a common root spending secret, not equal diversified owner commitments. Self deposits, donor change, claim payouts and other own outputs derive their owners from fresh output nonces. External receive-code transfer outputs use the address-derived nonce authenticated by the receive credential. Spend nullifiers continue to bind the root spending secret and the complete note commitment; no extra salt or per-code private key is added to note payloads or donor memos.

`ShieldedMerkleRoot(MAX_DEPTH)` wraps `BinaryMerkleRoot` from exactly `@zk-kit/binary-merkle-root.circom@2.0.0` for the 32-level note trees and 64-level lineage trees. The project wrapper statically restricts `MAX_DEPTH` to 32 or 64 and unconditionally checks the depth's bit width and `depth <= MAX_DEPTH`, including disabled membership slots. The library constrains the index to `MAX_DEPTH` bits and computes the path with the same circomlib Poseidon ordering and compact path semantics. The bare library does not reject an excessive depth, so the wrapper's bounds must remain. Required root equality, conditional memberships and unused-slot normalization remain at their call sites. The Merkle wrapper preserves compact-path roots and does not itself change commitment/nullifier formulas. Current shielded proving/verification keys, browser artifacts, Solidity verifiers and manifests must match the complete circuit statements, including mode-bound owner authorization and receive-code version checks; future circuit changes require regenerating the matching artifacts.

Circuit quality takes precedence over constraint counts: interfaces must make their trust assumptions clear, security bounds must remain explicit, and tests must check protocol semantics independently. `ShieldedBudgetNoteTags` owns the private-budget, identity-budget and owner-authorization purpose tags so fund, claim and their test harness share one definition. Merkle tests compare every legal depth against independently computed JS Poseidon roots, with separate direction, invalid-witness and disabled-slot cases. Pinning the dependency does not replace the project's bounds or regression tests; any library upgrade requires another review and regenerated artifacts. The library's core has related historical PSE review evidence, but that does not constitute a complete audit of version 2.0.0, this wrapper or the protocol.

Before the receive-credential and view-bound-budget changes, the pinned compiler produced 2,006 constraints for shield, 57,700 for Fund, 68,714 for Claim, 75,070 for PrivateTransfer and 75,357 for Unshield. These are historical counts; current circuit artifacts and manifests define the implemented statements. The power-17 Phase-1 file remains pinned.

The following historical experiment predates the switch back to the fixed library. On 2026-10-04, the second optimization round (budget-tag reuse plus the project-owned Merkle selector) was compared with the preceding shared-domain implementation on macOS, Node v26.9.0 and snarkjs 0.7.5. It did not isolate the Merkle change. Each variant received one warmup and five alternating measured runs in fresh Node CLI processes. `groth16 fullprove` timing includes witness calculation and proving; proof verification runs separately. The fund fixture creates an initial private budget; claim uses 12 periods and a second identity-bound budget. Every proof verified and every public signal matched between variants.

| Circuit | Median fullprove, first → second round | Median peak RSS, first → second round | zkey bytes, first → second round |
| ------- | -------------------------------------- | ------------------------------------- | -------------------------------- |
| fund    | 2.164 s → 2.108 s                      | 1,373.94 MiB → 1,374.70 MiB           | 35,834,726 → 35,482,066          |
| claim   | 2.741 s → 2.831 s                      | 1,821.02 MiB → 1,819.98 MiB           | 51,855,886 → 51,501,838          |

The FFT domains were unchanged. These small historical samples showed reduced constraints and key sizes, but did not establish a consistent proving-time or memory improvement. A later isolated comparison, holding all other current circuitry constant, likewise did not detect a stable browser proving-time difference between the library and project-owned Merkle implementations. CLI process measurements do not establish browser or mobile performance. The library choice is based on reviewability and maintenance responsibility; the unconditional project bounds and full protocol regressions remain necessary.

Public and private funding share `shield → donor VALUE → fund → child BUDGET → claim → child VALUE`. Initial/continuation `fundMode` is separate from budget kind and key mode. Both modes use the same `shielded_fund` circuit, proving key and verifier, with 26 public signals. The circuit retains both 64-level qualification paths and both 32-level note paths. The UI labels Public budget, Private (identity credentials) and Private (independent key) correspond to `(budgetKind, keyMode)` values `(1,0)`, `(0,0)` and `(0,1)`, respectively; the recovered summary's `bindingKind` matches `budgetKind`. The wallet checks the registered child’s proof-bound identity suite before offering public funding. Both `keyMode = 0` entries are claimable by anyone who can rebuild the child’s identity secret. Neither the circuits, which do not evaluate the identity KDF, nor the wallet check the child’s passphrase before funding; only Fund credentials require a nonempty passphrase. Public initial funding needs only the child's `personHash`, publishes ten canonical recovery fields and implicitly fixes the identity-derived owner. Private initial funding and refills verify matching Fund credentials and on-chain receive presentations and publishes ten zeros. Each funding proves donor ownership, conservation and the child’s current trusted endorsement under the policy’s parent version through `ShieldedDirectChildCurrent`, the template both Claim depths also use; it does not prove that the donor is that parent, so anyone may fund. Initial funding also proves a unique enrollment for the identity and policy. A continuation preserves binding, mode, private owner, P/E, period and start; cross-structure or mode conversion is rejected. Fund also requires `eligibleFrom + (templateRemainingPeriods + budgetPeriods) * periodDays * 86400 <= 2^64 - 1`. The bound is exact for initial funding. A refill counts the selected template and the new periods. Claimed periods and other refills also use indices, so the total enrollment can still exceed the uint64 time domain.

The two private entries use the same owner-bound BUDGET format and HPKE encryption. They differ in key derivation and authorization: identity credentials reconstruct mode-0 keys, while mode 1 uses separate Spend/View branches derived from the independent key root and requires their owner secret alongside the identity proof. The independent-key entry keeps the same identity and lineage requirements for claims.

Private kind-2 budgets are 284 bytes and authenticate owner, mode and complete viewing key with Poseidon5, plus distinct Fund/Claim origin tags. The two producer domains prevent a Claim continuation from masquerading as an original Fund budget. Public kind-5 budgets retain the 218-byte identity/terms structure and implicit mode 0. Private donor memo payloads are 428/460 bytes without/with allocation key; public memos remain 400/432 bytes. Recovery reconstructs the producer-specific commitment and retains complete receiving keys.

`claim` spends exactly one budget note. Each claim is bounded by that note's remaining balance; separate budgets require separate claims. It proves the identity, lineage from one accepted checkpoint through the same `ShieldedDirectChildCurrent` template as Fund at 32 or 64 levels, one to three mature unpaid periods and the authorized owner secret. Mode 0 requires the identity-derived secret; mode 1 requires the independent key secret with no identity fallback. Owner-bound budgets require their rule openings; identity budgets do not. The remainder preserves binding/mode and its fixed budget owner, while the VALUE payout derives a fresh owner from the same authorized root secret and its payout nonce; VALUE has no persistent keyMode. All 14 public signals exclude the private input identity, binding and mode. Each real period nullifier is `Poseidon5(S(1017), derivedSecretField, heirIdentityCommitment, P, periodIndex)`. The circuit computes the identity commitment from the private identity opening. Refills, budget bindings and key modes share this marker for the same heir and policy. A funder who knows the identity commitment, the derived secret and P can precompute real period markers and associate claims with periods.

All Fund and Claim operations include `lineageCheckpointId` in transaction data. The index authenticates its root pair and requires the proof-bound `asOf` to fall between checkpoint creation and retirement (inclusive). Retired checkpoints expire strictly 15 minutes after retirement, regardless of later writes or recurring roots. The ID is lookup metadata, not another circuit input: roots and `asOf` already bind the statement. The two-hour proof freshness and initial eligibility delay are unchanged. This gives an explicit maximum 15-minute qualification-revocation delay; independent historical roots are never combined.

`inputShardIds` remains in transaction data for the pool's per-shard known-root checks and the receive-authorization action hash. `ActionExecuted` reports the first two slots, repeating slot zero for single-input actions. The pool call data contains all slots. Fund, Claim and VALUE proofs receive roots and nullifiers without shard IDs. Initial Fund still requires matching shard IDs on chain and matching roots both on chain and in the circuit. VALUE circuits retain inactive-root repetition and all dummy/private-opening constraints; inactive shard-ID repetition is a client encoding convention.

`ShieldedPoolCore` maintains 32-level note shards and secret-derived spend/period nullifiers. The lineage trees remain 64 levels deep. `privateTransfer` and `unshield` default to one real input using `shielded_private_transfer` and `shielded_unshield`. Two to four real inputs use `shielded_private_transfer_4` and `shielded_unshield_4`; the browser downloads only the selected variant. Coin selection first tries one adequate note, then uses up to four notes. Every real VALUE input has a positive uint128 amount and shares the same root spending secret, chain and pool; each note's public owner commitment is derived from its own nonce. Four-slot enabled inputs are contiguous; disabled private openings are zero, their public roots repeat slot zero, and their slot-specific dummy nullifiers are distinct. The real spend nullifier remains derived from the owner secret and note commitment. Input sums are bounded to 130 bits; each individual input and each of the two outputs remains uint128, and unshield has one change output plus a zero dummy. Different public roots reveal multiple real inputs, while equal roots do not determine the count. `unshield` exposes its recipient and amount. Public budget facts cannot be made secret again, and proof shapes do not prevent timing, wallet or small-set correlation.

`npm run zk:setup` prepares the final keys and single-operator ceremony evidence for all fifteen Circom sets, then synchronizes their artifacts and derives the matching receive-link parameters and fixed verifiers. Local development, CI and release share this artifact set. Presentation circuits use the same shielded manifest as the other shielded circuits; the complete catalog uses one setup workflow.

The first setup validates manifest and toolchain pins, records the reviewed clean-commit sources,
and establishes a fresh compiled baseline. Earlier development proving files and their old
source/R1CS/WASM hashes are not required. Review the complete generated final bundle before
committing it. Runtime-only rotation and later release checks retain strict comparisons with the
reviewed final manifest and artifacts.

Daily `zk:build`, `zk:assets:fetch` and check commands reuse the pinned keys. A fresh checkout downloads the matching proving files; stale circuit sources or unavailable keys stop local deployment. Generating replacement keys requires an explicit `npm run zk:setup` for the complete catalog from a clean, reviewed commit on a controlled machine outside CI.

## Proof Transport and Permanent Routing

```solidity
struct ProofEnvelope {
  uint32 circuitId;
  uint8 proofEncodingId;
  bytes proofData;
}
```

- `circuitId` identifies the exact circuit/statement registered for the entrypoint's fixed purpose.
- `proofEncodingId` describes only how `proofData` is encoded. Encoding `1` is
  `abi.encode(uint256[2] a, uint256[2][2] b, uint256[2] c)`, exactly 256 bytes.
- The adapter validates encoding and public-signal length and calls the generated verifier. It must
  not interpret business fields or read DeepFamily state.
- `setCircuitVerifier(purpose,circuitId,adapter)` rejects ID zero, zero/no-code adapters, and any
  already populated route. There is no replace, clear, active, or latest operation. The adapter
  must report support for the requested purpose. Deployment and governance preflight also exercise
  that route with a valid reference proof.
- Within a deployed protocol generation, existing and new IDs under the same purpose may coexist
  indefinitely, provided each keeps that purpose's frozen public-signal ABI. Changing the signal
  count or order of a published deployment requires a new purpose/entrypoint and protocol
  generation; it cannot be installed behind an old route contract ABI. Before initial publication,
  the contracts, circuits, verifiers, artifacts and client can instead be replaced together and
  redeployed with the new ABI. The current unpublished fund protocol uses purpose 3 with 26 signals
  and does not retain the previous development ABI.
- A `circuitId` is not stored in `PersonVersion`, included in `personHash`, or used to infer any
  identity suite. Callers choose the route needed for each operation.

Current generated verifiers are:

- `contracts/verifiers/PersonCommitmentVerifier.sol` for 4 person-relation public signals;
- `contracts/verifiers/MintDisclosureVerifier.sol` for 7 disclosure public signals;
- eight shielded verifier targets for five action routes, with 7 to 26 public signals.

These ten verifier contracts share one `contracts/adapters/Groth16VerifierAdapter.sol` instance. The
adapter accepts the same encoding-1, 256-byte ABC payload and routes purposes 0/1 to identity
and disclosure, and purposes 2–6 to the five pool actions (pool action ID + 2). Transfer and
withdrawal use 10 public signals for one input and 16 for four slots. The adapter selects the matching immutable verifier directly from that length. Each route checks its supported public-signal length. The action is not a public
signal: the pool picks the purpose for its action, and the adapter handles proof transport only.

## Frontend and Shared Definitions

Cross-runtime definitions are owned by `packages/protocol-core/`:

- `mint.js` builds canonical public profiles and mint contexts, while `identity.js` computes the
  four disclosure fields that the contract reconstructs before verification;
- `proofDefinitions.js` maps purpose to circuit ID, encoding, and artifact descriptor, plus the
  person and disclosure proof definitions;
- `publicSignalSpecs.js` freezes field names, order, bit widths, and lengths, including
  their corresponding public-signal layouts;
- `proofEnvelopeCodec.js` normalizes snarkjs points and builds `ProofEnvelope`.

Browser artifact descriptors live in `frontend/src/shared/zk/proofDescriptors.ts`; Node descriptors
live in `lib/proofDescriptors.js`. Both consume the same protocol-core definitions. Runtime artifacts
are published under `frontend/public/zk/`, in `identity/` and `shielded/` subdirectories.

- `person_commitment.wasm`, `person_commitment_final.zkey`, `person_commitment.vkey.json`;
- `mint_disclosure.wasm`, `mint_disclosure_final.zkey`,
  `mint_disclosure.vkey.json`;
- thirteen shielded WASM/zkey/vkey sets under `shielded/`, including the two presentations;
- one shared `shielded/receive-link-keys.json` containing public linking parameters.

Fund uses `shielded_fund_final.zkey` for both initial funding and refills; its proving key is
37,656,753 bytes (37.66 MB). The browser reuses this key when the funding mode changes.

VALUE proving keys keep the unsuffixed filenames for the default single-input circuits.
The four-input variants use `_4` before `_final.zkey`:

| Proving key | Input capacity | Bytes |
| --- | --- | ---: |
| `shielded_private_transfer_final.zkey` | 1 | 8,700,657 |
| `shielded_unshield_final.zkey` | 1 | 7,728,381 |
| `shielded_private_transfer_4_final.zkey` | 4 | 26,440,125 |
| `shielded_unshield_4_final.zkey` | 4 | 25,467,849 |

The browser fetches the selected variant only. These are proving-key sizes; the
Groth16 ABC proof payload remains 256 bytes for either capacity.

Uncompressed presentation WASM/zkey files total 14,216,094 bytes (13.56 MiB) for receive operations
receipts or 14,355,354 bytes (13.69 MiB) for Fund; the link-key file adds roughly 17 KiB
shared across both kinds. Browsers load the needed presentation and do not download R1CS
files or a separate prover runtime. Linked proofs are 1,184 bytes for receive operations or
1,216 bytes for Fund. Each has eleven separate public signals. Transaction data and
ciphertext are additional.

The final shielded artifacts use the same logical `/zk/shielded/` paths in every environment and are installed in
`frontend/public/zk/shielded/` by `zk:setup` with the manifest recording their ceremony evidence. The
verification-key metadata is committed; the raw WASM/zkey files and their Brotli copies
(`<file>.br`) are not. They are pinned by the manifests' `wasmSha256` and `zkeySha256` of the original bytes.
R2 hosts every file at `<VITE_ZK_ASSET_BASE_URL>/<sha256>/<file name>.br`, with `Content-Encoding: br`, the
original content type and immutable caching. A build from a fresh checkout, such as Cloudflare Pages,
loads every proving file from there. A build that finds a local copy decoding to its pin (for example
after `zk:assets:compress`) serves it from its own `/zk` with `Content-Encoding: br` declared in
`_headers`, since every copy fits the Pages 25 MiB asset limit; copies that arrive still encoded or
stale fall back to R2. The `.br` suffix gives compressed objects separate URLs from previously
published uncompressed objects.

`npm run zk:assets:compress` validates the pinned files and writes the adjacent `.br` copies at
Brotli quality 5. `npm run zk:assets:publish` compresses the same way, reports sizes and uploads the
new objects; run it after any setup that changes a key.
Browser and Node fetch decompress the HTTP response automatically;
the loader checks the decoded bytes against the original manifest digest. `zk:assets:fetch`
installs the decoded files in a checkout, decoding any valid local copies first and downloading the
rest from R2. The Vite dev server serves the original local files.
Compression changes transfer size, while proving-key contents, prover memory, constraints and
submitted proofs remain unchanged. Business metadata keeps its existing gzip format.

### Automatic asset sync

Local `npm install` and `npm ci` install the Git hooks and fetch proving files
when `VITE_ZK_ASSET_BASE_URL` is already configured. CI keeps its explicit fetch
steps. After a branch checkout, merge or rebase, the hooks check the active
manifests and run `zk:assets:fetch`. A file-only checkout skips this step.
If a manifest has local edits, automatic fetch leaves the files alone.
Run `npm run zk:assets:fetch` to retry after configuring the host or resolving
local changes. A failed post-merge fetch leaves the Git merge in place.

Set `DEEPFAMILY_CLOUD_DEV=1` in an ephemeral cloud workspace to skip automatic
fetch on install, branch checkout, merge and rebase. This does not change
`npm run zk:assets:fetch`: run it with the configured public URL before tests
that need proving files. Hosted CI still fetches and checks the pinned files.

Fetch checks each raw file's SHA-256 and downloads only what it cannot restore
locally. Before replacing a raw file it keeps the previous bytes by digest in
`zk-artifacts/asset-cache/`. This lets a branch switch restore an unpublished
key. The cache is ignored by Git. Back up any unpublished keys before clearing it.

When a push changes the identity or shielded manifests, the pre-push hook
fetches the pinned files and runs
`npm run zk:assets:publish -- --if-missing`. With a configured public host, the
hook checks each object using an unsigned HEAD request. A complete public set
needs no R2 credentials. A missing object triggers the usual authenticated R2
publisher, which uploads only missing Brotli copies, then the hook checks the
missing URLs again. If the host is unset, the hook uses the authenticated R2
publisher directly. A failed check, download or publication stops the push.
Uploaded objects remain available if the Git server later rejects the push. The
server can also drop the idle connection during a long upload. In that case push
again: files that are already public are not uploaded twice. The hook needs a
checkout whose manifests and asset scripts match the outgoing commit. Push
different manifest sets separately.

With `DEEPFAMILY_CLOUD_DEV=1`, a manifest push still verifies the asset digests,
but then uses `npm run zk:assets:publish -- --check-public`.
This is a read-only check: a missing endpoint or object stops the push instead
of using R2 credentials. The GitHub integration job runs the same public
check and does not publish.

For server-side enforcement on `dev`, configure the repository Actions variable
`VITE_ZK_ASSET_BASE_URL` and require pull requests with the `slither` and
`build-test` checks passing before merging. Require these checks from GitHub
Actions and apply the rules without bypass. Verify them on a real pull request
before relying on server-side enforcement to replace any local scan.

An operator can still run `npm run zk:assets:publish` before committing a
reviewed setup. The hooks never generate or rotate keys. Follow the
[ceremony procedure](zk-ceremony.md) for release artifacts.

### Development key sizes

The current development keys measure as follows at Brotli quality 5 (decimal MB; future setup
outputs may have different sizes):

| Proving key | Uncompressed MB | Brotli MB |
| --- | ---: | ---: |
| `shielded_fund_final.zkey` | 37.66 | 20.80 |
| `shielded_claim_64_final.zkey` | 35.48 | 18.55 |
| `shielded_claim_32_final.zkey` | 27.68 | 14.52 |
| `shielded_private_transfer_final.zkey` | 8.70 | 4.70 |
| `shielded_unshield_final.zkey` | 7.73 | 4.23 |

All 30 WASM/zkey files total 259.86 MB uncompressed and 126.46 MB with Brotli. The browser
downloads only the files needed for the selected proof.

The unified `zk:check` first checks the shared shielded business public-signal schema and
its generated Solidity regions, then rebuilds all fifteen
circuits and checks artifact digests, shared linking parameters, derived verifiers, current
proofs and available Circom ceremony evidence. It uses the same pinned artifact set in every
environment; `release:preflight` also requires the other release evidence.

Shielded witnesses are assembled locally by the `shielded*Preparation` services, using
`packages/protocol-core/shielded-inheritance.js` and replayed public note and lineage events.

Proof generation and KDF work execute in dedicated Workers. Worker messages and long-lived caches
must never retain raw passphrases, salts, derived secrets, content digests, or witnesses after the
operation freezes its non-sensitive submission package.

## Optional gas reports

Gas reports are maintenance diagnostics and are not part of the normal command list:

```sh
LINEAGE_GAS_REPORT=1 npx hardhat --config hardhat.config.mjs --build-profile production --gas-stats test mocha test/contract-lineage-gas.test.mjs
SHIELDED_FULL_DEPTH_GAS_REPORT=1 npx hardhat --config hardhat.config.mjs --build-profile production test mocha test/contract-shielded-pool-core.test.mjs
```

Both use Hardhat's in-process chain. The lineage person-version case uses a verifier
stub; synthetic deep-tree updates measure gas without constructing billions of leaves.
They do not establish proof correctness or a live network's transaction limit. The
actual 64/32-depth proof check runs in `npm test`.

## Development and Release Workflow

Supported top-level commands:

| Command                        | Purpose                                                  |
| ------------------------------ | -------------------------------------------------------- |
| `npm run zk:fetch`             | Install the pinned Circom toolchain                      |
| `npm run zk:build`             | Compile all 15 Circom circuits                           |
| `npm run zk:setup`             | Generate final artifacts and evidence for all 15 circuits |
| `npm run zk:check`             | Rebuild and check artifacts, proofs and available ceremony evidence |

The shared build, setup and checking commands cover identity, disclosure and all thirteen
shielded circuits, including the two receive presentations. `npm test` runs the real receive
contract chain in both key modes and the complete 64/32-depth business proof; it
fails when required proving artifacts are missing or do not match their manifests.
`npm run test:circuits` separately compiles current shielded sources into temporary directories
and checks their constraints without proving keys, Powers of Tau, or browser artifacts. It is
included in `npm run check` and runs in an independent CI job. Negative witnesses must trigger
a Circom constraint assertion; malformed inputs and runtime failures fail the test instead.
`zk:check` first rebuilds all fifteen circuits and compares their artifacts with the pinned
manifests and derived verifiers. It proves the identity and disclosure fixtures, checks all thirteen
shielded artifact sets and available Fund/Claim fixtures, and exercises linked receive proofs.
It also verifies recorded ceremony evidence and the matching link-key/verifier bindings.
Release preflight additionally requires finalized ceremony evidence, independent audits,
runtime benchmarks and deployment acceptance evidence. Development keys cannot be used for a
production release.

The checked-in keys and current protocol release manifest are development-only. The manifest marks
identity suite 1 as `candidate-awaiting-device-benchmark`, trusted setup as requiring a
fresh v1 ceremony, and deployments as absent. Do not describe the protocol as production-frozen
until device benchmarks, attacker-cost analysis, a fresh reviewed setup, artifact hashes, golden
vectors, and deployment/runtime evidence have all been recorded and the release gates pass.

`zk:setup` uses the pinned public Phase-1 pTau installed locally at
`circuits/ptau/ppot_0080_17.ptau` or the file selected by `ZK_PTAU_PATH` and records the final
single-operator ceremony. Setup and verification check the pinned pTau hashes before use and do
not download it. Install it explicitly with `npm run zk:ptau:fetch`.

After all circuits and KDF profiles are frozen, the single
`npm run zk:setup` prepares the complete fifteen-circuit bundle and
matching link parameters. Review and commit its outputs before running the release
gates below; setup alone does not supply audit, benchmark or deployment evidence:

```bash
npm run zk:check
npm run release:preflight
```

See [zk-ceremony.md](zk-ceremony.md) for compiler provenance, contribution handling, artifact
installation, and optional multi-party setup details.

## Versioning Rules

- Identity suite IDs are append-only. A published ID's normalization, domains, salt
  derivation, Argon2 parameters, and field encoding must never be reinterpreted.
- A new identity suite normally creates a new `personHash`; relation proofs can mix self and parent
  suites because each role has its own private suite ID.
- If a new suite keeps the same circuit mathematics, it can use an existing compatible route. If
  packing or circuit mathematics changes, register a new `circuitId`; do not disable the old one.
- A public-signal ABI change on a published deployment requires a new purpose/entrypoint and
  protocol generation. Unpublished development deployments follow the complete-replacement rule
  described above.

## Security Properties and Limits

- A registered person hash supports offline comparison against guessed identity fields and passphrases.
- The relation proof authenticates the identity commitments and their submitter. Relationships and version references are public.
- Private funding requires a matching Fund credential, and the pool verifies its receive authorization before accepting funding. A public identity budget needs no recipient interaction, so anyone who can rebuild the heir's identity secret can claim it.
