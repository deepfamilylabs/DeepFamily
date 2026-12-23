# Contract security checks

The existing `npm run zk:check` validates the shielded business public-signal schema before
checking circuit artifacts and proofs. Its shielded selections run the same schema check;
identity-only selections retain their existing scope. No additional npm command is required.

`packages/protocol-core/shielded-signal-layout.js` defines ordered field segments, their applicable
actions, widths and eight business circuit variants. Protocol-core derives each action's fields
from these segments. The internal
`scripts/generate-shielded-signal-layout.mjs` generator produces the marked Solidity regions
in `ProofConstants` and `ShieldedPoolCore`. The pool builds shared segments once and appends
action-specific segments conditionally. The generator's `--check` mode rejects stale generated code
and disagreements with the Circom declarations and fixed verifier ABI. For each shielded
width it checks that the adapter chooses the matching converter, rejects mismatched lengths
and copies every input in order. Public-input membership
comes from `main { public [...] }`; signal order is checked against the template's input declarations.
After changing the schema, regenerate those regions with the script, then use the existing ZK checks
and real-proof tests. This generation does not replace circuit compilation or trusted-setup artifact
verification.

## Asset-pool operation sequences

`npm test` includes `test/contract-shielded-stateful.test.mjs`. The Solidity security workflow
also runs this file independently, without downloading proving artifacts.

Each sequence exercises all five pool actions, followed by pseudorandom actions against
native and ERC-20 pools. An independent note ledger and Merkle-tree reconstruction check
asset conservation, liabilities, recipient payments, roots, commitments, nullifiers and
events. Invalid proofs, repeated spends, duplicate nullifiers, unknown roots, rejected native
payments and fee-taking token transfers must leave the touched state unchanged.

These are contract-boundary tests using the existing exact-public-input mock verifier.
The model constructs conserving transitions, but the mock does not authenticate private
ownership, note openings or circuit constraints. Existing circuit and real-proof integration
tests continue to cover those properties.

The default seeds are `0x5eed1234` and `0xc0ffee`, with 32 random steps per seed and asset,
in addition to the initial five-action sequence. Failures identify their seed and step.
`SHIELDED_STATEFUL_SEEDS` accepts 1–8 distinct nonzero uint32 seeds, separated by commas;
`SHIELDED_STATEFUL_STEPS` accepts 16–256 steps. The existing Hardhat test command can select
this file when reproducing a failure.

## Family record sequences

`npm test` also includes `test/contract-family-reads-stateful.test.mjs`. Each sequence adds
versions, endorses, cancels, mints, transfers, pins, changes trusted accounts and appends or
seals story records in random order. A plain JavaScript model applies the same writes. Every
Reader query must return the rows derived from that model, including empty and oversized
windows, missing versions, unminted IDs and duplicate batch entries.

Expected rows come from the inputs and events of each write, never from another contract getter.
An error shared by a page and its single-record getter still fails. No event names a portrait's
pointer, so the test reads it once after the mint and checks the bytes stored there. Proofs use
the stub verifiers.

The default seeds are `1` and `2`. Each sequence opens with 29 writes that fill every kind of
list, followed by 60 random writes. All queries are compared after the opening and after every
20 writes. Failures identify their seed and step. `FAMILY_STATEFUL_SEEDS` accepts nonzero uint32
seeds, separated by commas; `FAMILY_STATEFUL_STEPS` sets the number of random writes.

## Solidity static analysis

**Handwritten production contracts must have zero High, Medium or Low Slither findings.**
An entry in the [reviewed baseline](../security/slither-baseline.json) cannot waive this rule.
Inline Slither suppression directives in production sources also fail the check.

Solhint enforces zero errors and zero warnings in handwritten Solidity, including test contracts.
The check rejects inline suppression directives and extra exclusions. The 13 paths in
[`.solhintignore`](../.solhintignore) must match the generated verifier catalog and each
file's SHA-256 must match its manifest. A handwritten file under `contracts/verifiers/` is
still linted.

Install the analyzer once with `npm run contracts:security:setup`. The setup script uses
Python 3.14.4 and `security/slither-requirements.txt` to create the ignored `.venv-slither/`.
Pass `-- --python <executable>` to select the Python installation. The check uses this local
environment by default. `SOLIDITY_SECURITY_PYTHON` selects an alternate analyzer interpreter.

| Command | Coverage |
| --- | --- |
| `npm run check:fast` | The commit hook runs Solhint, checks the exception policy and verifies source digests without Python or a Solidity build. |
| `npm run lint` | Runs the same Solidity checks, forces a production build and runs all 102 Slither detectors. |
| `npm test` | Runs the full lint gate before protocol, chain client and Hardhat tests. Passing `-- --no-compile` lets Hardhat reuse the analyzed build. |
| `npm run contracts:check` | Runs `npm test` against that build and checks deployable sizes and storage layout. |
| `npm run contracts:security` | Runs the production build and live analysis independently, including when an expired review blocks lint. |

The Python driver explicitly loads the current Hardhat production inputs. Missing artifacts,
stale source contents, partial coverage, zero analyzed contracts and analyzer failures all fail
the check. The driver fixes the hash seed and sorts Slither's cached Solidity calls by source
position so each `incorrect-return` path has a reproducible finding ID. The analysis report
records these settings and the check validates them.

The full report is written to `test-results/security/slither.json`. It excludes dependencies
and test contracts. Informational and Optimization entries remain visible and do not block tests.

### Automatic check on commit

The [Husky pre-commit hook](../.husky/pre-commit) runs `npm run check:fast` for every
commit. When the commit changes Solidity sources, compiler settings, root dependencies,
verifier manifests or Slither checks, it then runs `npm run contracts:security`. A failed
build, missing analyzer or unreviewed High, Medium or Low finding stops the commit.

Hardhat compiles the working tree. The hook checks that the relevant files match the staged
versions before and after analysis, so an unstaged fix cannot mask a finding. Stage the files
it lists, or set them aside with `git stash --keep-index -u`. A plain `git stash` would take
the staged contracts too. Unrelated local edits can stay in place.

Pushing does not run Slither. Git connects to the server before it starts the pre-push hook,
and GitHub drops a connection that stays silent for about a minute.

Git does not run the pre-commit hook for merges without conflicts, cherry-picks, reverts,
rebases or `git commit --no-verify`. The independent GitHub Actions scan covers these. It runs
for pushes and pull requests targeting `main`, `master` or `dev`.

### Reviewing findings

When reviewing these entries, keep the release checks in mind.

- The pinned Solhint rules require uppercase immutable names. Slither reports these names
  under its informational naming convention check.
- The pool, authorization state and private letter archive record `creationBlock` in storage.
  Turning it into an immutable would put the mining block number in the runtime bytecode.
  [Release planning](../scripts/lib/protocolReleaseManifest.mjs) computes the exact runtime
  hash before deployment, when that number is unknown.
- [GovernanceTimelock](../contracts/governance/GovernanceTimelock.sol) must resolve the
  inherited role hooks from OpenZeppelin's access control and enumerable extensions.
  Check the inheritance paths before removing a hook flagged as unused.

### Generated verifier exceptions

The only Slither exceptions are **33 High `incorrect-return` findings in 11 generated Groth16
verifiers**, three per verifier. These assembly exits return ABI `false` when a check fails.
Slither analyzes all 13 generated files, including both receive presentation verifiers.
Any other High, Medium or Low finding fails even in an eligible verifier.

The fast check derives eligible paths from the identity and shielded circuit catalogs. The
reviewed SHA-256 must match both the source file and its artifact manifest. The live check
also matches the exact ID, detector, severity, subject and every source on the reported
call path. A handwritten caller, a file added under `contracts/verifiers/`, an unrelated
detector or an obsolete review cannot use an exception.

### Handwritten contract checks

- [DeepFamily](../contracts/family/DeepFamily.sol) records version and trust changes
  and emits their events before notifying the lineage index. Endorsement fees and both
  recipients are determined before callbacks. A failed call reverts the entire transaction.
- [DeepFamilyReader](../contracts/family/DeepFamilyReader.sol) reads a bounded batch from
  the contract that owns each list. The limits are 200 ordinary rows, 100 story records,
  and 50 NFT profiles or owner records. The size check reserves at least 1,024 bytes
  of runtime code space for the DeepFamily implementation.
  The frontend divides larger endorser lists into batches and stops at the first match.
- [FamilyLogicLib](../contracts/family/FamilyLogicLib.sol) verifies the seven public signals
  against the mint request before storing the profile. Archive segments use Solady SSTORE2
  with a leading STOP byte. The reader checks the code length before reading a byte range.
- [ValidityWindow](../contracts/libraries/ValidityWindow.sol) takes the block timestamp
  explicitly. Deadlines and grace periods expire at the boundary. Checkpoint timestamps
  may equal creation or retirement time. These checks still depend on the chain clock.
- [Poseidon](../contracts/libraries/Poseidon.sol) calls the linked hash libraries through
  read-only interfaces. A transaction trace checks that the identity update uses
  `STATICCALL`. The tree tests compare roots and openings with independently rebuilt trees.
- [IdentityAuthorizationState](../contracts/receive/IdentityAuthorizationState.sol) reads
  the live root directly from the tree. Checkpoints preserve history and retirement times.
  Tests compare the current checkpoint with the tree before and after counter updates.
- [ShieldedNativePool](../contracts/shielded/ShieldedNativePool.sol) pays after proof
  verification and state updates. It checks the call result and ignores recipient return
  data. Tests cover altered recipients and amounts, refused payments and reentrancy.

### Verification key changes

For a key change, compare each affected file with the source matching the previous digest.
Check the key-derived Solidity output with `node scripts/check-zk-artifacts.mjs` and inspect
each flagged return path. Run `npm run contracts:security` after updating the reviewed entries.
The faster `--baseline-only` check validates source digests without running the analyzer.

The nine Shielded verifier sources in `c1597cd7` match their prior snapshots. The development
key rotation in `633e44fd` changed only `deltax1`, `deltax2`, `deltay1` and `deltay2` in each
of those files. Their 27 reviewed return paths remain unchanged.

The four-input PersonCommitment and seven-input MintDisclosure verifiers each have three
reviewed `incorrect-return` paths. An out-of-field input or failed curve operation must exit
the whole verifier call with a 32-byte false result. Returning to the assembly caller could
continue verification after a failed check. Both entry points are stateless. The adapter
forwards false to DeepFamily, which reverts with `InvalidZKProof` before persisting a version
or an NFT profile. [Verifier tests](../test/contract-groth16-verifier-adapter.test.mjs) check
the exact return data and [real proof tests](../test/real-mint-disclosure.test.mjs) check
non-canonical encodings of every identity and mint signal.

### UTC birth cutoff

The cutoff uses the block's UTC date. The March-based [Gregorian calendar calculation](https://arxiv.org/abs/2102.06959)
computes days within a century, a year and a month from their start dates. January and
February are months 13 and 14 of the preceding March-based year.
[MintCalendar](../contracts/libraries/MintCalendar.sol) converts the supplied timestamp to
the calendar date and computes the cutoff. The cutoff changes at UTC midnight, and earlier
cutoffs remain valid.
[The mint tests](../test/contract-mint-nft.test.mjs) compare Solidity with the client on
all 146,097 days of a full Gregorian cycle and check the transition out of February 29.
