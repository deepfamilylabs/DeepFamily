# Frontend Guide

The DeepFamily frontend is a React + TypeScript SPA built with Vite. It reads and writes on-chain data over JSON-RPC, generates/verifies Groth16 proofs in-browser, and encrypts/decrypts metadata client-side.

This document is the single source of truth for frontend architecture. [frontend/README.md](../frontend/README.md) only covers quick start and required env vars.

## Tech Stack

- React 18 + TypeScript, Vite 7, TailwindCSS
- Ethers v6 for chain reads and transactions
- snarkjs for Groth16 proof workflows
- React Hook Form + Zod for forms and validation
- React Router v7 for routing
- i18next for localization
- Vitest + Testing Library for unit/component tests

## Architecture

### Submitting a wallet draft

For a user-initiated write, capture `captureWalletDraft({ signer, account, chainId, isCurrent })` from `shared/clients/walletDraft.ts` before starting proof generation or gas review. The account and chain belong to the reviewed form; `isCurrent` must identify that particular form/run, not just a mounted component. Wallet lifecycle events also retire the draft, even if the same account reconnects. Add Version, inheritance (including approvals and pool creation) and private letters use this entry. ESLint rejects new frontend imports of the raw chain executor; existing unrelated callers are individually listed in the config.

Use `draft.submit` for the wallet handoff. After preparation it passively checks the selected account and chain, rechecks the draft, and sends once. Opening a permission prompt is a separate, user-initiated step. Once handed to a wallet a request cannot be recalled: keep recording the original public hash/receipt (including exact fee replacements), and use `draft.commit` for form updates. Never put private draft contents into a transaction record. Checking a previously submitted hash is a read, not another submission.

### Layered source layout

```
frontend/src/
├── app/         # App shell: providers, router, error boundary, layout/header/footer, shell-wide context
├── pages/       # Route-level composition; imports from domains + shared only
├── domains/     # Feature code grouped by bounded context
│   ├── config/        # Network/contract config context and UI
│   ├── inheritance/   # Multi-asset pools: private/public funding, claims, transfers, exits
│   ├── wallet/        # Wallet + network selection
│   ├── person/        # Person model, queries, UI coordination
│   ├── tree/          # Family-tree context/queries/selectors/services and view UI
│   └── transactions/  # Transaction flows and services
├── shared/      # Cross-domain utilities (no React Router, no page-specific logic)
│   ├── cache/         # Query cache + IndexedDB persistence
│   ├── clients/       # Ethers provider/contract clients
│   ├── config/        # Env-driven runtime config
│   ├── crypto/        # Worker-safe fresh-v1 identity/hash and key-derivation adapters
│   ├── identity/      # UI-safe adapters around protocol-core identity canonicalization
│   ├── zk/            # Worker-safe ZK helpers (proof I/O, hashing)
│   ├── ipfs/          # IPFS gateways + CID helpers
│   ├── model/         # Shared domain types
│   ├── lib/           # Small framework-agnostic utilities
│   ├── ui/             # Reusable presentational primitives (no domain coupling)
│   └── workers/       # Worker client wrappers (main-thread side)
├── workers/     # Crypto/ZK entries and the stateful shielded asset session Worker
├── abi/         # Synced contract ABI (do not edit by hand)
├── i18n/        # i18next initialization
├── locales/     # Translation resources
├── assets/      # Static assets imported by the app
└── shims/       # Browser/library shims and ambient declarations
```

### Key frontend files

Use the directory tree for ownership boundaries, and these files as first-read entry points when tracing behavior:

- App shell: `frontend/src/main.tsx`, `frontend/src/App.tsx`, `frontend/src/app/router.tsx`, `frontend/src/app/AppProviders.tsx`, `frontend/src/app/ui/Layout.tsx`
- Runtime config: `frontend/src/shared/config/env.ts`, `frontend/src/shared/config/networks.ts`, `frontend/src/domains/tree/config/familyTreeConfig.ts`
- Wallet connection and local transaction boundary: `frontend/src/domains/wallet/context/WalletContext.tsx`, `frontend/src/domains/wallet/services/walletProvider.ts`
- Domain gateways: `frontend/src/domains/tree/api/treeReadGateway.ts`, `frontend/src/shared/clients/personReadGateway.ts`, `frontend/src/domains/transactions/api/txGateway.ts`, `frontend/src/domains/tree/services/treeInvalidation.ts`
- Shared browser/Node contract mechanics: `packages/chain-client/` (contract boundaries, reads, transaction execution, exact receipts, canonical errors and Archive gas limits). Business event and content verification stay in domain services.
- Recommended-source management: `frontend/src/domains/person/services/trustedEndorserService.ts` and `frontend/src/domains/person/queries/useTrustedEndorserAccess.ts`.
- Tree runtime: `frontend/src/domains/tree/context/TreeViewContext.tsx`, `frontend/src/domains/tree/context/useTreeGraphState.ts`, `frontend/src/domains/tree/services/treeTraversalOrchestrator.ts`
- Worker and proof boundaries in `frontend/src/workers/crypto.worker.ts`,
  `frontend/src/workers/zk.worker.ts`, `frontend/src/workers/shieldedAsset.worker.ts`,
  `frontend/src/workers/shieldedAssetSession.ts`, `frontend/src/shared/workers/`,
  `packages/protocol-core/identity.js`, `frontend/src/shared/crypto/identityHash.ts`, and
  `frontend/src/shared/zk/proofDescriptors.ts`
- Family inheritance: `frontend/src/pages/InheritancePage.tsx`,
  `frontend/src/domains/inheritance/services/inheritanceChain.ts` (tree replay and legitimacy
  lookup), `frontend/src/domains/inheritance/services/shieldedFundingPreparation.ts` (unified
  funding), `frontend/src/domains/inheritance/services/shieldedClaimPreparation.ts` (unified
  claims), `frontend/src/domains/inheritance/services/shieldedAssetRegistry.ts` (pool discovery),
  `frontend/src/domains/inheritance/services/shieldedWalletRecovery.ts` (historical recovery),
  and `packages/protocol-core/shielded-inheritance.js` (commitments and claim math)
- Boundary tests: `frontend/src/shared/config/env.test.ts`, `frontend/src/pages/TreePage.test.tsx`, `frontend/src/domains/tree/api/treeReadGateway.test.ts`, `frontend/src/domains/transactions/api/txGateway.test.ts`, `frontend/src/pages/InheritancePage.test.tsx`

Update this section when adding or moving stable entry points, route groups, domain gateways, app providers, shared config/client/cache layers, worker boundaries, or boundary-level tests. Do not list ordinary leaf components, local renderers, or one-off helpers here; keep them discoverable through their owning directory.

### Page layout

`app/ui/Layout.tsx` owns the single `PageContainer` for ordinary routes, including Create, Inheritance, Search, Person, Story Editor, Terms and Privacy. This sets their shared maximum width, responsive horizontal padding and top spacing. Bottom spacing includes the fixed status bar and device safe area through `--app-statusbar-h`. Ordinary page components lay out their own sections and gaps without another page container or outer vertical padding. Content-level reading widths, such as the legal text column, remain local.

Home, People, Family Tree and Genealogy Book use the full-width branch. They place containers inside their own sections or manage their canvas and paper surfaces. `PageHead` remains the shared title component.

### Dependency direction

Imports must flow **downward** through the layers:

```
app  →  pages  →  domains  →  shared  →  (workers / abi / i18n / assets)
```

- `shared/` must not import from `domains/`, `pages/`, or `app/`.
- A domain can consume a sibling domain only through its public `index.ts` entry. Implementation files remain private to their owning domain. Framework-free models and generic UI used across domains belong in `shared/`.
- Contract result parsers, `NodeData` merge helpers, and shared read gateways used by multiple domains live under `shared/model` or `shared/clients`; import them from there rather than through domain re-exports.
- `pages/` compose domains; they should not contain reusable logic — extract to the relevant domain instead.
- Code imported by a worker (`workers/*.worker.ts`) must stay worker-safe: no React, no DOM, no `window`. Put such code under `shared/crypto/`, `shared/zk/`, or `shared/lib/`.

`project/architecture` resolves relative paths before enforcing layer direction and domain entries, including re-exports, dynamic imports and TypeScript import types. Its negative fixtures cover new domains without a manual domain list. ESLint also treats Hooks ordering and dependency violations as errors. Lifecycle subscriptions use stable callbacks; event callbacks that need current committed state can use `shared/ui/useLatestCallback` without restarting their subscriptions.

Cross-runtime identity, encryption, archive, and ZK protocol definitions live in the private
`@deepfamily/protocol-core` workspace. Shared proof definitions and codecs remain browser- and
Node-neutral, with no filesystem access, `snarkjs`, artifact paths, or browser URLs. Node artifact
candidates belong in `lib/proofDescriptors.js`; browser artifact URLs belong in
`frontend/src/shared/zk/proofDescriptors.ts`.

`frontend:source-rules` keeps frontend source inside its owning layers, keeps `scripts/check-root.mjs`
from printing a passphrase, and keeps Argon2id behind `@deepfamily/protocol-core`.

Contract mechanics live in the browser/Node-neutral `@deepfamily/chain-client` workspace,
separately from protocol algorithms. `index.js` only exports the following modules:

- `contracts.js`: ethers contract construction/instrumentation; view calls, simulations and
  gas estimates attach canonical errors while preserving the original contract APIs.
- `execution.js`: `runChainRead` executes one read or estimate; `executeChainTransaction`
  executes the supplied send callback once and tracks its receipt. It captures a block anchor
  before sending, awaits `beforeSend`, checks the current lifecycle, and restores
  `replaceableTransaction(fromBlock)` for ethers contract responses.
- `receipts.js`: receipt hash/status checks, confirmation and timeout policies, and fee-only
  replacement matching across chain/from/to/calldata/value/nonce. Deployment and journalled
  recovery can explicitly reject replacement following.
- `errors.js`: one safe error contract for category, operation, code, manual retry eligibility
  and public transaction context. Original errors retain domain/ethers decoding fields;
  the public details exclude calldata, credentials, proofs and arbitrary diagnostic causes.
- `transport.js`: validated public error DTOs for Worker messages. Callers provide sanitized
  wording; raw errors, causes, RPC payloads and proof inputs never enter the DTO.
- `wallet.js`: actual network/account checks, using raw `eth_chainId` when available to avoid
  stale cached network information. Endorsement checks its configured scope before reads,
  approval and endorsement submission.
- `gas.js`: supported Archive network profiles and pure gas limit validation.

No shared operation retries automatically. Frontend lifecycle cancellation, private-pool
output/nonce reconciliation, CLI wording, and production release checkpoints remain
caller-owned policies using the same execution boundary. Durable callers journal submission
through `onTransactionSubmitted` before waiting and resume with `waitForTransactionHashReceipt`.
A caller that needs to reconcile a reverted receipt explicitly sets `requireSuccess: false`.

Pages compose domain operations and cannot import contract/provider factories or construct
ethers clients; ESLint enforces this boundary. `shieldedPageService` owns pool discovery and
creation, and `trustedEndorserService` owns recommended-source reads and writes.
`shieldedWalletSubmission` owns approval and counter wallet calls;
`useShieldedSubmissionCoordinator` records only their public submission identity. The wallet
and Worker each retain their own provider lifecycle. A wallet pending-request refusal releases
the new local submission only when no hash or receipt is known; broadcast or uncertain
submissions continue through reconciliation rather than opening a second send.

### React page and transaction UI structure

Pages and modal contents are composition shells. They should wire route/modal inputs, feature hooks, and presentational sections, but should not own large business flows, contract calls, worker calls, cache mutation, or long JSX blocks.

Use this responsibility split for React page and transaction UI code:

| Responsibility            | Preferred location                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| UI rendering              | Pure component / section component                                                                           |
| Stateful UI coordination  | Feature hook, such as `useAddVersionFlow` or `useEndorseTargetStatus`                                        |
| Complex flow state        | Reducer or explicit state machine in the owning domain or feature `model/`                                   |
| Pure domain logic         | Types, schema, parser, reducer, transition function, and framework-free helper in domain or feature `model/` |
| Side effects              | Service, gateway, worker client, contract client, or cache coordinator                                       |
| Route / modal composition | Page shell or modal content shell                                                                            |

Component props should describe the data and actions a section needs. Do not pass a whole domain object through a section when a smaller view model is enough. DOM events should stay at input boundaries; pass parsed business values upward.

For TypeScript:

- Exported props and public contracts should prefer `interface`.
- Union state, literal steps, mapped types, utility types, and composed internal types should use `type`.
- Shared section/hook/service types belong in the owning domain or feature `model/*Types.ts`; private one-off types can stay near their usage.
- Generics should be limited to genuinely reusable hooks, helpers, and adapters.

Transaction modal flow models may start under `domains/transactions/ui/<flow>/model/` when they are local to one UI flow. Move them upward only after another flow or non-UI caller has a real reuse need.

Each transaction flow should have one canonical React flow hook. When the flow is owned by a transaction modal, place that hook under `domains/transactions/ui/<flow>/hooks/useXxxFlow.ts` and make it the only React orchestration entry point for that flow. Do not keep a parallel `domains/transactions/flows/useXxxFlow.ts` compatibility hook. Shared non-React behavior belongs in `domains/transactions/services/*`, `domains/transactions/api/*`, `domains/transactions/model/*`, or `shared/*`.

### Local development wallet transactions

All wallet connections, reconnects, account changes and network changes create their ethers provider through `domains/wallet/services/walletProvider.ts`. In Vite development mode on the built-in Hardhat network (31337, `http://127.0.0.1:8545`), an ordinary transaction without an explicit nonce reads the node's fresh pending transaction count immediately before sending. This bypasses stale injected-wallet nonce tracking after instant mining or local seed transactions. Each approval and subsequent contract call reads separately. Sends for the same wallet provider and account are serialized, including across provider recreation, and failures release that queue without automatic rebroadcast. The adapter checks the node and wallet chain IDs and passes the chain ID with the nonce. Explicit nonces and other networks retain wallet-controlled behavior; production builds do not enable this adapter.

### Transaction flow state

Complex transaction UI must use an explicit state machine. Avoid representing mutually exclusive states with independent booleans such as `isSubmitting`, `isSuccess`, and `hasError`.

Prefer a discriminated union that makes illegal combinations impossible:

```ts
type TransactionState<TResult> =
  | { step: "idle"; message?: undefined; result?: undefined; error?: undefined }
  | { step: "checking-target"; message: string; result?: undefined; error?: undefined }
  | { step: "validating"; message: string; result?: undefined; error?: undefined }
  | { step: "preparing-proof"; message: string; result?: undefined; error?: undefined }
  | { step: "encrypting"; message: string; result?: undefined; error?: undefined }
  | { step: "waiting-wallet"; message: string; result?: undefined; error?: undefined }
  | { step: "approving"; message: string; result?: undefined; error?: undefined }
  | { step: "submitting"; message: string; result?: undefined; error?: undefined }
  | { step: "confirming"; message: string; result?: undefined; error?: undefined }
  | { step: "success"; message?: string; result: TResult; error?: undefined }
  | { step: "error"; message?: string; result?: undefined; error: FriendlyError };
```

UI should derive rendering from `state.step`, `state.result`, and `state.error`, not from scattered local flags.

The concrete `useTxFlow` model uses a discriminated `status` union and a separate `tracking`
union (`none`, `submitted`, `confirmed`). Runners publish actual hashes through
`update.submitted()` and successful receipts through `update.confirmed()`. UI workflow errors
can coexist with a confirmed transaction when a later read fails; the public transaction
context must survive normalization without copying secrets or arbitrary wallet diagnostics.

`FriendlyError` means the app's normalized user-facing error shape, such as the result of `getFriendlyError` or a transaction-domain type with the same fields. Do not invent a new incompatible error object for each flow.

`normalizeFriendlyError` is the single presentation conversion. `getFriendlyError`, story
wording and normalized Error objects delegate to it. Its `ChainFriendlyError` result always
includes the canonical chain category, operation and public context, while domain mappings
select the appropriate translated message. A confirmed transaction or known submitted hash
must never become retryable merely because a later read or UI update failed.

Avoid long-lived nullable transaction state shapes such as `status + error | null + result | null` for complex flows. If multiple transaction UIs need a shared state model, make the shared model a discriminated union instead of adapting UI code around nullable fields.

Sensitive inputs must not enter React state, reducer state, props, persistent storage, or logs. Passphrases, seeds, and raw identity material should be read only at the user action boundary and passed directly to a worker client or service, then cleared as soon as possible. Reducers may store non-sensitive derived status, validation results, task progress, friendly errors, and final non-sensitive results.

Before the asset Worker posts a successful result, `shared/workers/shieldedAssetResults.ts` validates it against the method's strict DTO schema. Unknown fields are rejected recursively and schema diagnostics stay in the Worker. `exportRecoveryMaterial` is the explicit recovery-secret export; its result must still go directly to the transient recovery field. This guards DTO structure, not arbitrary information encoded inside an allowed string, and does not replace secret-lifetime tests or the other Workers' purpose-specific contracts.

### Error handling

Use the narrowest recoverable error surface:

- Field validation errors: inline field error, with `aria-describedby` where relevant.
- User action failures: toast or action feedback with a retry path when possible.
- Transaction failures: transaction error panel or flow state error with a friendly message.
- Async RPC, network, and worker errors: catch in the feature hook/service boundary and convert to friendly flow state or toast.
- Render crashes and unrecoverable UI failures: app-level Error Boundary.

Do not add new `alert()` calls. Existing `alert()` usage should be replaced as the owning flow is refactored.

### Data fetching strategy

Keep the existing service/gateway boundary as the default data access pattern. Components should not bypass domain services or gateways to talk directly to providers, contract clients, worker clients, or low-level cache internals.

Do not introduce TanStack Query, React Query, or SWR as a prerequisite for page cleanup. They may be evaluated later for read-only, idempotent, cacheable data where repeated hand-written loading/error/cache/refetch logic becomes costly.

Good candidates for a future data fetching library:

- Read-only chain queries such as person details, version lists, and tree summaries.
- NFT/story metadata and other remote resources.
- Repeated cross-page queries that need request deduplication, background refresh, polling, pagination, or unified cache invalidation.

Poor candidates:

- Wallet transaction submission, approval, confirmation, success, and error flows.
- ZK proof generation, metadata encryption, file upload/download, or other one-shot task flows.
- WebSocket or event subscriptions with dedicated lifecycle management.
- Optimistic updates that need strong pending/confirmed/reverted semantics before the state model is designed.

If a data fetching library is introduced, query keys must include all result-affecting dimensions such as `chainId`, network, account, contract, person hash, and version. Defaults such as `staleTime`, `gcTime`, `retry`, and `refetchOnWindowFocus` must be configured intentionally to avoid accidental RPC load.

### Snapshot reads and NFT lists

[readSnapshot.ts](../frontend/src/shared/clients/readSnapshot.ts) selects a block for a
query and pins subsequent pages to it. The client requests the canonical block by hash.
If the provider rejects that selector, it uses the block number and checks the hash again
after the read. Returning to the first page retains the cursor. Resubmitting a search
starts a new cursor. Supplementary labels require the exact block of their source rows.
When that block disappears, search retries the page and its labels together once.
Source changes discard pending results. The cache separates network, RPC endpoint,
proxy, Reader, viewer, block and calldata. Reader calls and Archive bytecode reads
share a queue with four active requests per provider.

A batch reduces the number of calls. Pinning a block keeps their results consistent.
For example, a transfer between two ownership pages can move the final NFT into an
already visited slot. Both pages must see the same ownership order. Each independent
query checks the chain and block before and after reading, including on a cache hit.
The checks on either side of the read are sent together, so each side takes one round trip.
A refresh selects a new head. A lost snapshot restarts the operation once. A fixed
supplementary read fails with its source instead of switching blocks independently.

[Tree traversal](../frontend/src/domains/tree/services/readTreeGraph.ts) resolves the
root, recommended sources, visible descendants, co-parents, pins and profiles at one
block. Progress updates during traversal. The graph is published after the final
block check, so a reorganization can discard the entire attempt. Relationship changes
and endorsements trigger a fresh traversal. The detail dialog rechecks ownership
on open. Archive metadata and record pages, including the bytecode used to verify
the contents, share one snapshot. A lost block restarts the complete story read.
If a transaction receipt clears the cache during a tree read, the active build
restarts once on a fresh block. A cancelled build cannot restart or replace the graph.
If a required version batch fails or the final snapshot check fails, the page
keeps the last validated tree and offers a retry. An initial failure without a saved
tree shows the error and retry action in place of the loading indicator.

[The last complete tree](../frontend/src/domains/tree/services/savedTree.ts) of each
RPC endpoint, contract set and wallet is saved in IndexedDB with its root and options. The next
visit shows it as soon as the contract addresses are verified, then replaces it as a whole
with the tree read from the chain. It is not shown for another root or other options, and it
is deleted when the root no longer exists or the recommended sources hide it. Trees that a
receipt or a cache clear left incomplete are not saved. A person opened in the meantime keeps
the details already read when the tree is replaced.

[Story previews](../frontend/src/shared/clients/storyPreviews.ts) read Archive
summaries for the NFTs displayed in the current projection. The Encyclopedia
count includes each displayed node with at least one ordinary record. The people
page fetches verified biographies for visible cards, extending the read to all
projected people for text searches. The genealogy book loads biographies before
PDF export. These previews share the validated tree block. Each summary includes
record zero when it exists. Full details and the story editor reuse it, then load
subsequent references from index one. Token searches read the identity and story
page at the same block. Opening a biography in a list skips the full profile read.

The frontend requires a matching Family, Reader and Archive with bounded summary reads.
Startup probes version, relationship and story batches with empty arrays, queries a
zero-length `listVersionEndorsements` page with an explicit viewer and checks the Family
and Archive bindings before querying the tree. A failed probe offers a retry. Address
resolution updates the active session in memory. Saving user preferences is separate,
so a late response cannot overwrite a newer root chosen in another tab.
The frontend never switches to per-token state and record queries. The Reader validates
the requested IDs once, then makes one Archive call for up to 100 distinct previews.
A proxy bound to an earlier Archive needs a [matching deployment](contracts.md#story-queries).
Set the configured Reader address before serving this frontend.

Version pickers batch avatar availability. Standalone visible portraits coalesce
profile queries per collection. Portrait bytes load only on demand via `tokenURI`.
Endorsement and mint status combine the target and wallet reads at the same block.
Submission checks use current state and mint verification reads the profile and
story summary at the receipt block.

[familyBatches.ts](../frontend/src/shared/clients/familyBatches.ts) groups up to 200
distinct versions and 50 distinct profiles per call. Tree nodes use complete relationship
records. Person NFT pages reuse cumulative counts within a snapshot and fetch the
intersecting mint ranges. The wallet gateway reads up to 50 owner summaries per call.
If a profile prevents decoding a page, it recovers ownership independently and splits
the profile request within a failure budget. A failed ownership lookup surfaces an error.
The UI displays a public name, a nickname or the token ID, and distinguishes an
unavailable profile from a hidden field. Portraits and verified biographies load on demand
in search lists. See the [benchmark and reproduction steps](batch-read-optimization.md).

### FamilyTree rendering pipeline

The tree UI is a **pipes-and-filters** pipeline. Every view renders by passing data through the same fixed sequence:

```
ViewModel  →  Layout  →  Viewport  →  Renderer
```

- The pipeline order is fixed (Template Method). Views orchestrate stages; they do not reshuffle responsibilities.
- **Layout** and **Renderer** are pluggable strategies. New views swap only geometry and visuals while sharing ViewModel and Viewport.

| Stage     | Responsibility                                                                                     | Code                                        |
| --------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| ViewModel | Single source of truth for `graph`, `nodeUiById`, selection, and user actions (open/copy/endorse). | `domains/tree/ui/useFamilyTreeViewModel.ts` |
| Layout    | Pure geometry: positions, simulation coordinates. No DOM, no modals, no filtering.                 | `domains/tree/ui/layout/`                   |
| Viewport  | Zoom, pan, and minimap; shared across graph-based views.                                           | `domains/tree/ui/GraphViewport.tsx`         |
| Renderer  | Draws nodes/edges and wires view-specific interactions using ViewModel + Layout output.            | `domains/tree/ui/renderers/`                |

**Rules for view code**

- Do not re-assemble node UI fields or re-derive graph structure inside a view — consume ViewModel output.
- Do not put filtering, modal wiring, or data fetching inside Layout.
- Tree view actions should flow through `TreeInteractionProvider`; page shells bridge those actions to person modals and transaction side effects.
- To add a new view, implement a new Layout and/or Renderer and plug it into the pipeline. Do not duplicate ViewModel logic.

### Version NFTs and endorsements

A version can carry several NFT submissions. By default, the family tree, people list and
version search show the most recent mint. To keep a specific NFT on display, connect a
wallet on the configured network and open a node. Select the pin icon beside **NFT**,
choose a thumbnail, then confirm **Pin NFT**. **Use latest NFT** clears the pin.
Both actions require a wallet transaction and gas. Each choice is public on chain and
applies to that wallet, person and version across devices.

Every query that displays a pin passes the snapshot's wallet address as the final
`viewer` argument. The public view and count-only reads use the zero address, so a
wallet can load public counts without reading its pins. Version caches and tree snapshots
separate viewers. A nonzero `pinnedTokenId` supplies the `displayTokenId`. Otherwise the page uses
`latestTokenId`. Direct `/person/:tokenId` URLs always show the requested NFT. A pin has no
effect on endorsements, fees or ownership.

The node dialog calls `listVersionTokens` only when the pin control is expanded. It
pages through thumbnails in mint order. The mint result uses the `PersonNFTMinted`
event in the confirmed receipt. Version views refresh through the Reader
and reload NFT details by token ID when the displayed submission changes. Person search uses
each row's `tokenCount` from `listVersionEndorsements` to page across all submissions
in version order, then mint order within each version.

The frontend caches NFT details separately from the optional biography. It reads the first
Archive payload only for the biography schema. If the reference or payload cannot be verified,
search keeps the NFT details visible and reports that the biography is unavailable. A later
request can retry the archive read even while the NFT details are cached.

Both endorsement dialogs require a loaded fee and balance before enabling submission.
A successful quote of zero is valid. If the fee changes, review the refreshed quote and
confirm again. After any required approval, the frontend estimates the exact endorsement
call and adds a 20% gas margin, rounding up. An estimation failure stops the endorsement.
An approval that already confirmed remains on-chain.

Both dialogs allow users to pick the fee recipient before submitting. The default pays
the version contributor, and choosing an NFT pays its owner at execution. The confirmed result shows
the actual recipient and share. If another device already endorsed this version, the dialog
reads the active target from `endorsementOf` and offers cancellation. The signed cancellation
binds the displayed version and NFT choice. Cancelling may temporarily interrupt claims that
rely on that endorsement. A separate endorsement can be submitted after cancellation confirms.

### Trusted-source filtering

The tree can hide person versions that aren't vouched for by a root-defined allowlist. It is gated by the `VITE_SHOW_TRUSTED_SOURCE_FILTER_TOGGLE` env var and the in-app **Trusted Sources** switch (Family Tree config panel); the choice persists per browser.

The version contributor manages recommended sources. Removing a source can pause an inheritance
claim until the selected parent version has a qualifying source again.

- **Trusted sources** = the `trustedEndorsers` of the _root_ version (`DeepFamilyReader.listTrustedEndorsers`), not of each node.
- **Visibility rule** — `isVersionEndorsedByAny` shows a node when a trusted account's active version from `endorsementOf(personHash, account)` matches the node's version. Either the contributor or an NFT may be the selected recipient.
- **Default**: on, so a fresh user already sees the filtered view.
- **Edge cases**:
  - Root version has _no_ trusted endorsers → nothing to filter by, so the full tree is shown and the switch has no visible effect.
  - The root version itself isn't trusted-endorsed → the whole tree renders empty with a "root not endorsed by any recommended source" message.
  - Toggle hidden via env (`VITE_SHOW_TRUSTED_SOURCE_FILTER_TOGGLE=0`) → filtering is forced on and cannot be turned off in the UI.
- **Where it lives**: the allowlist fetch and per-node predicate live in `domains/tree/context/useTreeGraphState.ts`; pruning runs during traversal (`domains/tree/services/treeTraversalOrchestrator.ts`) and is enforced again at projection time (`domains/tree/selectors/buildViewGraph.ts`), so hidden versions never leak into the view even from shared edge caches.

### Shielded family inheritance

`/inheritance` discovers canonical pools through `ShieldedPoolFactory` and uses
`ShieldedErc20Pool` or `ShieldedNativePool`. Its entry screen first unlocks a
credentials session with the original person details and identity passphrase.
Identity and independent-key recovery both start from this form.
With one supported suite, unlock derives the identity locally. The form previews the
person hash as details are entered and cancels the preview when unlocking.
The first entry in `SUPPORTED_IDENTITY_SUITE_IDS` is the default for new identities. The
current configuration enables suite 1. A release adding an ID lists it in both the SDK and
`protocol-release-manifest.json` and keeps earlier IDs enabled. A new ID can reuse the same Argon2id parameters.
The ID enters both the salt and the identity commitment, so the same credentials yield a
different person hash under each ID. In **Add Version**, the person, father and mother
each start with the frontend's default suite. When that default is greater than 1, each
identity passphrase label has an **Identity protocol** menu. Any supported suite can be
selected before entering credentials, including for an identity used only off-chain.
After passphrase confirmation the menu identifies existing records, earlier parent
references and older activity. A person's choice determines which record receives the
new version. A parent's choice determines which identity is referenced and which
record versions can be selected. A history read failure offers a retry and leaves the
locally derived identity available for the selected suite.

**Mint NFT** targets a person hash and an existing version. The form reads the identity
suite from the lineage index. The user supplies the original identity details and
passphrase locally. A matching person hash unlocks the read-only identity fields.
The proof worker checks the identity again before submission.

All ten visibility switches start off for every NFT. Previously disclosed identity fields
are marked across all versions of that person. Users can explicitly select those fields,
choose individual fields, publish all filled fields or hide all. Blank contributor fields
are omitted even when selected. An explicit zero on a selected date component is shown as
unknown. The preview distinguishes earlier disclosures, new registration fields and
self-reported details, including a nickname, portrait and biography.
The optional nickname, portrait and biography are public independently of those switches.
The mint form and wallet confirmation preview show the exact NFT description derived
from the public biography. Up to 512 UTF-8 bytes fit, including an ellipsis for longer
text. Expand the full biography to review everything that will be archived. Turning
off biography publication removes both the full text and the description from the
submission. Earlier biographies without an excerpt remain available in the archive.
The browser crops JPEG, PNG and WebP locally, re-encodes the pixels to a 256 × 256 JPEG,
strips metadata and targets at most 8 KiB with a 16 KiB hard limit. A custom portrait needs
its own confirmation. The preview shows a portrait only when the user selects and confirms one.

The [on-chain profile](contracts.md#nft-minting-with-disclosure-proof) fixes the choices
for that token. Views use only its selected fields. The page title uses the full name
disclosed on that NFT, its nickname or `#<id>` in that order. If both names are
public, the preview lists the nickname under the full name. When neither name is
public, it shows `#…` until the mint receipt identifies the token. When a portrait is missing, the
People page uses a local person icon on cards, list rows and the story dialog.
The family tree and encyclopedia leave the portrait out. The mint confirmation shows
the NFT identified by its receipt. People cards, list rows and the three interactive
family tree views show the wallet's pinned NFT or the latest NFT for that version.
The story and tree node dialogs show an uploaded portrait beside the title. The pin
control, search results and endorsement picker show each token's own portrait when available.
Selecting a thumbnail and
choosing its number in the dropdown update the same endorsement choice.

The client checks `profile.avatar.payloadLength` before requesting artwork. It reuses the
profile read or fetches `getNFTProfile` when a picker has only a token ID. Empty references
skip `tokenURI`. For a known portrait the client reads `tokenURI` directly. Views share
in-flight requests and cached results for the same network, RPC endpoint, proxy and
token ID. The thumbnail queue allows four concurrent reads and drops pending requests
when thumbnails leave the viewport. Detail views can load immediately. An image failure
leaves the profile and actions available.

The frontend asks the user to unlock the record and generates a proof for each new mint.
The worker and the UI check all [seven public signals](zk-proofs.md#seven-public-signals)
against the selected identity, disclosure choices and mint context. Only `identityCommitment`
and `suiteCommitment` are sent in the commitments tuple. The wallet submits a single
public profile, and the contract reconstructs the other signals from the mint arguments
and sender. The contract accepts the same proof from the same wallet for identical inputs.
Another mint during the preview leaves the prepared proof valid.

With multiple supported suites, **Unlock** derives candidates on the device. At one block
on the current network it checks family registrations and parent references, then scans the factory's verified pools
for notes that each remaining candidate can open. This finds an unregistered identity wallet
even when its notes are in a different asset or have already been spent. A temporarily
retained person hash also identifies the same credentials after an application lock. A single
match opens directly. For several matches the user selects one. Each choice shows its suite,
why it is offered (a person record, a child's parent reference, or wallet activity) and its
full person hash. A complete search with no matches opens the default. An incomplete search
reports an error. Users can retry or select their known suite, including for an identity used
only off chain. Because one set of credentials can hold a wallet under each suite, the asset
overview names the open wallet's suite beside its person hash.

After unlock, the wallet scans the selected pool. Claim verifies that the unlocked identity matches the
budget's heir commitment. Independent-key recovery also works when the hash preview is unavailable.
The form passes raw fields to the Worker. Names and passphrases share the same
trim-only text preparation. Independent asset-key credentials require a nonempty prepared passphrase. The Worker
derives its independent-key identity secret and reconstructs identity proof material separately.
If only the proof path is
unavailable, the credentials session still opens the workspace for independent-key
recovery and matching VALUE use, without requiring a person record on the
current chain. Asset selection follows credentials unlock. Metadata failures
preserve verified raw integer amounts with unknown precision.

The workspace shows the asset overview, a task list and the selected task's form
beside a live receipt. Each part shows what the current choice needs and folds the
rest: something with a single answer is not asked for, and a less common option
opens from a text button beside the usual one.

Until an independent key is usable, the overview is one card with the identity wallet's
spendable and budget balances, above a single line that offers to unlock or create the
independent key. With a usable key both private wallets stand side by side, or as tabs on
a phone, and the current one is chosen on its card; it controls every deposit, spend,
budget funding and claim. A wallet that was current before its key became unavailable
keeps its card, which asks for that key. A loaded independent key that differs from the
pinned one leaves the card's radio unchecked, showing the pinned fingerprint, until the
user accepts the new key by choosing it again. This choice is separate from the
receive-code type and the funding entry, which select the recipient's authorization mode.

The task list has three purposes: **Private assets** (**Deposit**, **Transfer** and
**Withdraw**), **Child budgets** (**Fund** and **Claim**) and **Private letters**. Only
the current purpose lists its tasks. Opening another one starts with its likeliest task: a
transfer if the wallet has a spendable balance and a deposit otherwise, a claim if it
holds a budget and funding otherwise, and writing a letter. The number of periods that can
be claimed now is shown on **Claim**, or on **Child budgets** while that is closed. On a
phone the purposes are tabs above a row of tasks.

Each form sits beside a receipt that lists only what is known so far, totals the result
and holds its confirmation. On a phone the receipt follows the form until it has an amount
or a problem to show, and is then a bar pinned above the status bar. A task that cannot
start says why and offers the next step in place of its form: an empty wallet offers a
deposit or its receive code, and a wallet without a budget offers its budget receiving
credential. Funding that exceeds the balance offers a deposit with the missing amount
filled in, and the completed deposit leads back to the funding draft.

Funding takes three steps, child, arrangement and entry, with one open at a time. A
finished step folds into a line that says what was chosen and can be reopened; its
controls stay mounted, so closing a step keeps what was entered. The parent version is
asked for only when the parent has several. Existing arrangements are listed only if they
can fund the chosen child. The recommended entry is shown first and the others open under
**Other funding methods**. The receipt previews estimated dates from the first period to
the last for a new arrangement. A refill shows the number of added periods and keeps the
original claim schedule without restarting period numbering. Claiming names a single
budget instead of offering a choice, lists the due periods to choose, and folds the funded
periods ahead, taken from the Worker's next period index and count. A spend plan lists its
confirmed steps, with their hashes, above the remaining ones and shows proving and sending
progress inside the step being sent.

A wallet card's **Receive code** opens a side sheet that generates the code at once and
shows it first, with the expiry and the revocation of old codes folded below; **Generate
receive code** appears only to retry a failure. Only a usable independent key (verified,
backup complete) offers **Receive code** and **Keys** (backup). A newly created key offers
only its mandatory **Back up and verify independent key**; with no key, the overview
offers **Unlock independent key** and **Create independent key**. Creation explains what
the wallet is for and lists its generation methods unselected, and choosing one creates
the key at once. Receive codes do not manage keys. A claim without a usable independent
key offers to unlock the original one: an existing budget can be claimed only with its
original key, since creating a replacement cannot change the budget's owner. Independent
key management opens in the same side sheet while the overview,
navigation and task drafts stay mounted underneath. Closing the sheet keeps drafts
and selections, clears displayed secrets and pauses any backup drill. The backup
lists its 24 words masked until shown; the Worker's material is written straight
into the page, never into React state. Amount drafts are separate, and
transfer/withdrawal selections are allowed candidates for the 8-input planner. The
overview groups balances and VALUE notes by actual owner and pool.

Creating or importing a root requires the current credentials session.
Replacing the independent key or starting a backup drill uses `clearIndependentKey`: it wipes the root,
spending/viewing keys and displayed material while retaining the independent-key identity
secret and available identity proof material. Changing task or receive-code type
does not lock. A pool change within the same configured factory retains the
credentials and root and invalidates the previous pool's history, witnesses and
prepared work. Full locking or changing credentials clears both secret paths,
roots, caches and preparations. Public identity drafts may prefill an application
lock; passphrases are never retained. Explicit exit, idle expiry and disconnect
forget the public draft.

Budget funding has three entries:

- **Public budget** fixes `keyMode = 0` and needs only the registered child's
  person hash and terms; it publishes identity and terms without child secrets,
  an independent root or a receive code.
- **Private (identity credentials)** fixes `keyMode = 0` and uses an
  identity-derived budget receive credential. Only this entry offers code generation from
  the child's complete identity credentials, which also reconstruct its keys.
- **Private (independent key)** fixes `keyMode = 1` and uses the recipient's independent-key
  budget receive credential. Its spending/viewing keys need both the independent key root and the
  independently derived independent-key identity secret. Code issuance refuses identity-derived
  spending or viewing keys in this mode. Claims retain identity and family, period and
  enrollment checks.

The two `keyMode = 0` entries derive the budget owner from the child's identity secret. Anyone who
knows the child's identity details and passphrase can claim them, including whoever registered the
child or the child's children, because registration needs the same material. The wallet does not
check the child's passphrase before funding. Budget receive credentials, including codes generated
from the child's credentials, require a nonempty passphrase, so identity-credential funding is
unavailable for a child registered with an empty passphrase. A public budget needs no credential:
for such a child anyone who knows the identity details can claim it, while the child cannot unlock
the identity wallet in this app. Independent-key funding relies on the authenticated credential
channel.

Both private entries use the same note encryption. They automatically check the
selected child and code type; users do not save or compare fingerprints. The
code must come from the recipient through a trusted channel. Switching entries
clears receiving material and preparations while preserving the child, version,
rule, amounts and payment owner. Original funding templates fix their entry and
receiving key. All entries follow `shield → donor VALUE → fund → child BUDGET →
claim → child VALUE`; funding consumes donor VALUE.

Any unlocked wallet may fund. The qualifying parent is the unlocked identity by default, or another person looked up by person hash through the Worker's `fundingFamily` call, which reads that person's versions and children from public lineage records in the configured read mode. The funder selects one of that parent's person versions, unless there is only one, and a direct child currently eligible under it. Eligibility is per parent version: the child's endorsed version must name the parent, and its endorser must be trusted by the selected parent version. The policy fixes that version for later refills. Funding proves nothing about the funder's relation to the parent. Existing arrangements are listed under their own parent once a child they can fund is chosen, and changing the parent clears the arrangement, version, child and receiving code. For a refill, the recovered template supplies the original budget terms. An empty choice list reports no matching loaded records; it does not establish that no version exists outside the scan scope. A new policy uses a per-period amount, period duration and funded-period count. Before any consolidation, the Worker refuses a funded-period count whose last periods would fall due after the uint64 time limit; for a refill it also counts the template's remaining periods. An existing policy fixes its original terms. Private refills preserve the original owner, mode and viewing key; public refills preserve the original identity-bound schema. A policy draft's public handle survives preparatory consolidation, so a later funding step does not silently create a different policy. Changing the parent version, per-period amount or period length, or leaving the task, discards that draft.

#### Independent keys, backup and recovery

One asset Worker holds an independent credentials-session handle, its
`independentKeyIdentitySecret`, optional identity proof material, and at most one
root-derived independent key slot. The identity-derived slot needs no root backup.
The independent key slot combines its 32-byte `independentKeyRoot` with the independent-key identity
secret before deriving separate spend/view branches. This secret comes from an
independent Argon2id invocation over the person details and passphrase after the shared trim-only
preparation; it is not derived from identity proof KDF output, suite or commitment. The independent
key domain separation and field encoding remain separate from the person identity derivation.

**Shielded Key** and **24 English recovery words** encode the same original
32-byte root. Neither includes identity details or passphrase. The codec uses
no extra mnemonic password, while spending/viewing key
recovery requires the original person details and passphrase as well as the
root. Losing the original credentials prevents recovery even with an intact
root backup. The independent key path has one fixed derivation rule independent of identity
suite defaults. The project is unreleased and implements no compatibility or
migration path for old development derivations or backups.

Create and verify a new key in this order:

1. Unlock the original credentials, then explicitly create a random root or
   choose wallet signing. Both sources begin with `backupRequired`.
2. Save either the 24 words or Shielded Key independently and privately; it is
   the DeepFamily independent key root, not the ordinary wallet's phrase/private key.
3. Start verification. `clearIndependentKey` removes independent keys and displayed material,
   preserving the credentials session and independent-key identity secret.
4. Manually re-enter the saved material. The Worker derives it again and the
   application automatically checks its retained original fingerprint. Only
   this import completes the drill; re-signing cannot replace it. Users neither
   save nor compare fingerprints.

Existing keys have three recovery paths after unlocking the original
credentials: full recovery words, Shielded Key, or an original-wallet signature.
All three routes unlock the derived key directly, without a saved fingerprint,
funds history, local cache or original device. Words and Key decode to the same
root and mark its source `imported`. This works for a newly verified wallet that has never received funds,
after a full lock, and on another computer. The backup formats and derivation
remain unchanged; users save only the existing 24 words or Shielded Key.

Successful recovery means the application has installed the key derived from the
provided backup or signature and credentials; it does not externally authenticate that they
are the user's original backup or identity. Different identity details or a
different passphrase derive another wallet even with the same root backup.
An empty scan cannot validate the input. The restore form explains this boundary
without requiring users to save, enter or compare an additional fingerprint.
The Worker requires the current credentials handle and rechecks it before
installing asynchronous results. When an internal expected fingerprint is
available for a backup drill, a mismatch is still rejected before root installation.

Signature recovery applies only to keys originally generated by wallet signing;
randomly generated keys require their saved words or Shielded Key. It requires
the original signing wallet as well as the original
identity details and passphrase. Wallet/device changes can produce a different
valid signature and root, even for the same address and message. The form explains
this limitation without blocking the derived wallet: if the original balance is
not found, use the saved 24 words or Shielded Key. No history scan is required to
unlock by signature, and an empty scan does not prove that the signature, backup
or credentials match the original. Failure never creates another root or changes
key mode.

Pending new-wallet fingerprints are internal trusted challenges retained in
`sessionStorage` across full locks and same-tab reloads, with memory as the
fallback when storage is unavailable. They contain no roots, signatures, words,
Keys, identity credentials or credentials handles. The Worker client supplies
these `pendingBackupFingerprints` automatically to import and signature-restore
requests; users do not save, enter or compare them.

After unlocking the original person details and passphrase again, manually
importing saved words or Key unlocks the derived key even without a retained
challenge or funds history. A matching pending challenge completes the original
drill and only that completed challenge is removed. A
matching re-sign can restore the pending backup-export flow, retaining
`backupRequired`; it cannot finish the material drill. Wrong credentials,
wrong material and failed imports do not consume the
original challenge. The panel clears learned fingerprints, backup
acknowledgement, verification progress and displayed secrets whenever the
credentials handle changes. History scans find assets and no longer control
whether a recovered key can be used.

Closing the tab or moving to another device does not transfer the challenge.
The original raw backup and original credentials are sufficient to unlock there;
local challenges are not a prerequisite. Original-wallet signature recovery is
also directly usable, subject to the signature reproducibility limitation above.
These local workflow
markers do not prove where users saved material or introduce another spending
condition in the circuits. This recovery change does not alter circuits, public
signals, contracts, backup formats or key derivation.

| Operation                                    | Required material                                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recover and use matching VALUE               | Original credentials session and verified independent key root; active identity proof capability and a current-chain person record are unnecessary |
| Generate an identity-authorized receive code | Its original identity proof capability plus the selected verified independent key slot                                                             |
| Claim a independent-key BUDGET               | Original identity proof material, verified independent key root, and existing family, period and enrollment eligibility                            |

The credentials handle exists independently of the nullable identity DTO.
Identity proof failure does not erase successfully derived independent-key credentials;
independent-key KDF failure installs no credentials session. A stable independent key does not
migrate old budget commitments between identity suites. The circuits continue
to authorize VALUE with final spending secrets and note openings; they do not
verify this client KDF relationship. VALUE has no permanent historical key-mode
or root-source label.

#### Pool recovery and transactions

Initial and continuation funding share `shielded_fund`, with the same 26 public signals and Fund action. The proof-bound `fundMode` selects initial funding with both 64-level qualification paths or continuation funding with the historical budget template; donor and template note paths retain their 32-level bounds. The Worker downloads and caches one WASM/proving-key pair for both modes, and rejects unsupported modes before proving.

The page automatically scans only the selected pool after identity unlock, after a transaction, or when returning from confirmed independent key recovery. The overview refresh control rescans the selected pool and then discovers and scans every pool in the currently configured chain and factory, listing each pool's verified raw balances or an unknown balance; this does not traverse past factories or other chains. Factory enumeration verifies `PoolCreated` history against `poolCount`. Pool recovery verifies immutable wiring, public trees, action history and `nullifierCount` at a fixed block/hash anchor. Bad pools have independent failure boundaries and unknown balances; healthy pools retain their results. A failed family-record check preserves recovered VALUE balances and reports that family records are unavailable beside the parent-version field; it is distinct from a confirmed empty version list. Refreshing retries the check and reloads any selected third-party family at the recovered wallet's block. It preserves the selected version and child while they are still eligible. Historical spent and zero-value donor change notes preserve authenticated original Fund templates, private viewing keys, policy openings and allocation keys. Claim remainders cannot replace those templates. Later pools under the same configured factory need no new root backup. To scan another chain/factory scope, use its trusted application configuration. Recovery words and Key do not embed discovery metadata.

For ordinary-wallet deposits, **Deposit to** selects identity credentials or the independent key as the new VALUE notes' owner. This determines spending authority and recovery requirements, rather than a different encryption algorithm: both use the same HPKE note encryption and `shield` circuit. Transfers, withdrawals and donor budget funding use **Use balance from** to select the existing VALUE owner. Each request carries that explicit `slot`; the Worker requires its available keys, including verified recovery and completed backup for the independent key. Receive-code type and the budget claim filter do not change either choice. If a selected key becomes unavailable or changes, prepared work is invalidated and the user must restore it or explicitly choose another key; the application never silently switches to another owner.

An independent deposit or payment choice is bound to the selected key fingerprint and retained across pool navigation. Restoring the same key preserves that choice; opening a different verified key requires explicitly selecting it again before a deposit or payment can be prepared. Key sources and fingerprints are available in collapsed key details, including on the wallet card; expanding those details does not accept a replacement key.

Budget funding, transfers and withdrawals default to automatic note selection from the selected owner's available positive VALUE notes. Transfers and withdrawals from a wallet with several balances also offer manual selection, under **Choose which balances to use**, to limit the permitted candidate range, including more than four candidates when consolidation is needed. The Worker does not require consuming every permitted candidate and never uses notes outside that range or from another owner. Transfers and withdrawals default to their single-input circuits (`shielded_private_transfer` and `shielded_unshield`, 10 public signals). If a permitted note covers the amount, selection uses the smallest adequate single note so the Worker downloads only that smaller circuit’s artifacts. Otherwise it selects up to four notes and uses the `_4` circuit and artifact filenames (`shielded_private_transfer_4` or `shielded_unshield_4`, 16 public signals), padding unused slots when two or three notes are spent. For example, paying 3 from permitted notes of 1, 2 and 10 consumes the single note of 10 and returns 7 as change; allowing only 1 and 2 uses the four-input variant in one transaction. When no single note suffices, selection first avoids extra consolidation transactions, then seeks an exact amount within four inputs; otherwise it prefers less change, breaking equal-change ties with fewer inputs. Single notes and pairs are checked across all permitted candidates; larger combinations use a deterministic 250,000-visit search budget with amount bounds and duplicate-value pruning. Exhausting that budget retains the best valid covering subset found, without claiming a globally optimal result or limiting which candidates may be permitted. Amount comparisons use bigint token units. Budget funding retains its single-input final operation and does not add a consolidation merely to avoid change when an adequate donor note exists. When a payment needs preparatory consolidation, the Worker plans the complete same-owner consolidation/payment sequence and validates integer conservation and output capacity before the first step. It does not automatically move funds between owners. Claim options group budgets by allowance for display, but each claim spends exactly one budget note and up to three due, unpaid period indices; the selected identity and original budget authorization still control claim eligibility.

Transfers and withdrawals show the complete transaction plan for one review before proving. The review shows the balances the plan actually consumes, each transaction's inputs, payment or consolidation amount, change and destination. Manual selection also shows the permitted candidate range; automatic selection omits that extra summary. Single-step plans omit the repeated per-step input total. Confirming approves the displayed plan; each on-chain transaction still requires its own wallet confirmation. Each step is then proved and locally verified, its gas is estimated and checked, and the wallet signs it with the reviewed fee caps, nonce and expected chain ID. After a consolidation receipt the flow scans again, replacing spent inputs with the positive consolidated outputs. It continues under the existing review only if the rebuilt continuation matches the approved remainder; a changed plan requires a new review. Original balance numbers remain stable during the plan; new confirmed consolidation outputs are labelled as merged balances. The user can stop the remaining transactions while the plan is running, preserving completed transactions. Waiting for review preserves the normal idle lock; locking, navigation, changes to the request or a wallet change invalidate approval. The flow also stops when a step does not shorten the plan or a transaction fails or is rejected. There is no automatic retry or consumption outside the candidate range. Progress uses neutral stage labels; only wallet confirmation adds an instruction asking the user to act. Deposits, budget funding and claims keep their existing confirmation flows.

The ordinary wallet `G` supplies deposits and gas; it does not determine either slot's owner. Signature source `S` is needed only for signature-root creation/restoration and may differ from `G`. Changing `G` invalidates prepared work without rederiving funds. ERC-20 deposits check the connected wallet's token balance before approval and proof preparation, and read it again after proving before gas estimation. A sufficient allowance does not establish a sufficient token balance. Allowance reads distinguish loading, failed checks and insufficient approval. The flow reads allowance again immediately before deciding whether to request approval. When allowance is insufficient, **Approve and deposit** starts the selected-amount approval and continues to the deposit after its public receipt succeeds and the allowance, balance and unchanged request are rechecked. Both transactions still require wallet confirmation. Approval alone does not deposit funds, and an account, network, amount or selected-owner change prevents the old request from continuing. Transaction feedback identifies approval and deposit separately, and starting either operation clears the previous inline result so a later failure cannot appear beside an earlier success. Public wallets, their funding links, deposit/exit amounts, timing and unusual amounts can associate private activity; the panel explains these limits without claiming complete anonymity.

Transaction errors and progress belong to the active wallet sheet while it is open, and are not repeated in the background receipt. Completed consolidation steps remain distinct from a finished payment; if the plan stops or a later transaction fails, the completed count stays visible and automatic balance refresh preserves the transaction error. Empty claim states distinguish unavailable eligibility data, exhausted funding and unconfirmed family eligibility. When more than three periods are due, a verified remaining count explains the next batch; limited scans omit an unverified count. Candidate totals have one display owner. Missing asset precision stays explicit in amount fields, balances, errors and saved receipts as raw units.

Inheritance actions reuse the Add Person transaction timeline and success summary. Only the active working step animates; wallet confirmation uses the awaiting-user marker, and transaction buttons and plan headings do not add their own spinners. A confirmed final payment replaces the form and submission button with a completion view containing its actual amount, action and hash, without a second confirmation sentence. It stays visible while balances refresh. **Start another transaction** opens a new form with the submitted amount, funding-period count or claim-period selection cleared; asset and wallet choices remain. Explicitly choosing another task or wallet also clears the completed task's submitted input, while preserving unrelated drafts. Approval and consolidation receipts, failed or cancelled transactions, and unresolved submissions preserve the form and draft. After a successful claim, balance refresh does not automatically select more periods. A late confirmed receipt enters completion only if the original request, secret session and connected wallet are still current; a new payment requires fresh valid amount or period input.

Unknown letter submissions retain their original message ID, transaction hash and expected public registration fields. The current unresolved draft also retains its preparation until it is resolved or explicitly replaced; archived checks retain no proof or ciphertext. Checking a letter only reads its authenticated registration and original receipt; it never requests a wallet transaction or discards an unresolved result because a proof expired. Editing cannot discard an unresolved submission; explicitly starting another letter retains the original result and check action. Preparation, wallet confirmation, chain confirmation and inbox reads use one progress display. Cancellation and transactions not submitted remain distinct from unknown or failed public results, including after read-strategy changes. Read-strategy changes preserve in-flight sends; wallet/session invalidation still clears prepared secret material.

An existing verified key's settings offer optional backup inspection and recovery review. A newly generated key still requires its original backup verification. Credential expiry applies only to a newly generated receive code or budget receive credential and does not change budget schedules or revoke old credentials. Identity-wide revocation includes both credential types and wallets on the current chain, keeps its confirmed receipt visible, and takes effect within the authorization lifetime.

A receive code needs the unlocked identity and selected slot, with independent-key mode past its recovery gate. Its proof binds identity, owner, viewing key, key mode and credential version. Credential version 1 defines the packet format. The issuer uses the recipient’s identity suite as a private proof input bound into the identity commitment. The packet and issuer public signals carry no separate identity-suite or independent-key derivation identifiers. When a payer generates a code from credentials, funding uses the registered child’s suite and checks the person hash. Otherwise, with several supported suites, the recipient’s credentials go through the lookup that **Unlock** uses, so the code reaches the wallet that the recipient’s own unlock opens: a single match is used, several matches are offered with the same explanations, no match uses the default, and an incomplete lookup reports an error. The payer can instead select a known suite. A budget credential for a child whose suite is not indexed accepts only that child’s person hash. Ordinary packets are 385 bytes before Bech32m encoding, producing 629-character `dfrecv` codes instead of 657 characters; Fund packets are 401 bytes (655 characters). Ordinary encoding uses one header byte, `(version << 1) | keyMode`, and packs the big-endian counter and expiry into the first 16 bytes of the address diversifier, followed by 16 fresh random bytes. Decoding reconstructs the same 8 ordinary or 9 Fund issuer signals; circuits and verifiers are unchanged. The former 402-byte ordinary and Fund layouts are rejected. Ordinary codes generate a fresh diversified receive address on each issuance and bind `ownerCommitment = Poseidon3(1013, ownerSecret, ownerNonce)`, where the complete address digest determines `ownerNonce`. The random tail supplies 128 bits of fresh diversifier randomness, without establishing a security level for the entire protocol. Packing does not hide the counter or expiry, and the unchanged authorization alias can still link codes and budget credentials. Budget receiving credentials use the same packed one-byte header and retain their standalone counter and expiry, original X25519 key and fixed `Poseidon2(1013, ownerSecret)` owner. The code fingerprint includes the authenticated receiving address and excludes randomized proof bytes. The main-thread verification display and the asset Worker's payment preparation both verify the code; preparation also checks the intended child/mode before any consolidation. A valid proof does not authenticate which independent root the recipient intended: anyone holding the recipient's identity credentials can produce another valid mode-1 code. Payers do not confirm a fingerprint, so the code must come from the recipient over a trusted channel and should be shared privately.

VALUE notes use `Poseidon3(1013, ownerSecret, note.nonce)` for their owner. External receive-code transfers use the address-derived ownership nonce; deposits, own change and claim payouts choose fresh note nonces. Recovery and input selection verify each note against the selected root spending secret rather than comparing its public owner to the wallet's fixed budget owner. Notes with different diversified owners can be consolidated or spent together under the same root. This adds no note fields, per-code private-key backups or changes to budget and donor memo lengths.

First use requires no recipient registration or transaction. Credential creation
and renewal happen locally after reading the latest shared authorization counter;
payment checks the latest state again. The asset Worker uses Circom and snarkjs for
both issuance and presentation. LinkG16 links their ordinary Groth16 proofs over
the same hidden credential fields and rerandomizes them before submission, keeping
the original code, alias and identity off chain for receive operations. There is
no recursive verifier circuit or separate Go/WASM runtime. The original identity
preimage, canonical alias and key-ownership constraints remain in the issuer.

Secrets, roots, note openings and witnesses remain in `ShieldedAssetSession`;
React receives public handles, amounts and proofs. Locking, scope changes,
disconnect, navigation, pagehide, idle expiry and explicit cancellation invalidate
secret processing and stale responses. Hiding locks except during an explicitly
pending wallet request with the existing two-minute deadline; both hidden-page
handlers use that same rule and clear displayed secrets. Manual locking and
pagehide always end the session.

For independent-key signing, capture the credentials handle, Worker generation,
request ID, signer/connection instance and connection generation, account and
protocol context, then await
`clearIndependentKey` and recheck that snapshot. Start the wallet-request window only
around the actual `signMessage` call, with an independent awaited timeout.
Always end the window before checking visibility, deadline and the snapshot. A
still-hidden page locks and discards the response. A visible, current response
passes the expected credentials handle to the Worker, which checks again before
installation; the panel rechecks context after it returns. Hidden pages during
clearing or Worker derivation follow ordinary locking. Native wallet account, chain and disconnect events immediately invalidate the
connection generation and lock an active signature flow before React refreshes
its signer. A new connection with the same address, a later unlock, or a late
signature cannot revive the old request.
Pool changes within the same factory preserve secrets and drop the previous
pool's preparations. Busy work suspends idle locking; fee approval waiting does
not.

Before requesting a wallet transaction, the flow records its public nonce, block and expected outputs. Unknown results block another submission and display pending feedback while the page automatically checks the result. Tracking records label consolidation and final-payment submissions separately. Public records contain no private plan amounts; scoped current-plan receipts retain those only while the original session is current. Late consolidation confirmation reports only consolidation success and does not complete the final payment. Unknown approval outcomes use a neutral, clearable result and refresh allowance rather than claiming failure or continuing payment. Public transaction context and receipt tracking live in the in-memory transaction center, survive secret locking and application navigation, and resume automatically when returning to the same pool. Automatic checks can locate unknown hashes by replaying unfiltered public output events and checking the original nonce at the same block; unresolved checks retry every five seconds. Explicit wallet rejection releases the pending guard; ambiguous RPC failures do not. Clearing secrets cannot revoke a wallet request already issued, and returning to the page never automatically resubmits it.

All Fund and Claim operations prepare both lineage trees, their checkpoint ID and `asOf` at the same
authenticated block. Proof generation and the final submission check use `isKnownCheckpoint`, so
unrelated updates do not discard a preview during its checkpoint's 15-minute retirement window.
The transaction must execute before that deadline; requesting a wallet does not restart it.
The two-hour proof freshness and initial eligibility delay are separate rules. Qualification
revocation can take up to 15 minutes to take full effect, including collection of mature unpaid
budget periods during that window.

Lineage and authorization preparation default to local reconstruction (`stateReadMode: "rebuild"`).
With IndexedDB available, first use downloads bounded global pages of the current authorization
nodes, lineage leaves and version/endorsement/trust metadata at one fixed block. These requests
contain no selected person or alias. Historical counter updates are not replayed to bootstrap.
Lineage reconstruction includes retained old versions and allocated inactive slots, since those
remain part of the protocol state. The client validates canonical node references, hashes,
physical metadata openings, complete roots and checkpoint before publishing a candidate.

Public nodes and metadata are stored as individual IndexedDB records. Later operations,
page reloads and short-lived receive-code Workers share that local public database. Selected
paths and family records are read locally, without restoring or copying the whole global tree
into memory. An unchanged checkpoint (and unchanged version count for lineage) can advance the
verified block without scanning empty block ranges. Otherwise only unfiltered new events and
metadata pages for all changed global slots are applied. Large deltas switch to another global
current snapshot, preserving the chosen reconstruction mode. In-memory protocol trees use
structural sharing for constant-time clones and an indexed lineage leaf lookup.

Scopes bind the chain/deployment identity and contracts. Updates are staged privately and
published with atomic page/cursor or dirty-node/checkpoint transactions and revision checks.
Cooperating tabs use Web Locks; IndexedDB compare-and-swap checks also reject stale writers.
The last 32 committed ranges retain rollback journals. A verified chain reorganization rolls
back to a matching anchor, or downloads a new global snapshot if the journal is insufficient.
A lagging RPC or unavailable old block does not erase a newer verified cache. Local corruption
fails closed; an invalid committed cache is discarded so the next attempt downloads global data.
Network errors never trigger target-specific fallback. If IndexedDB is unavailable, the retained
in-memory event-replay API remains the reconstruction path; storage quota/open failures are
reported rather than silently changing the user's mode.

Downloads commit each completed page and resume from the same canonical block after interruption.
Verification is repeated on resumed candidates; saved progress never certifies mutable local
records. Workers report aggregate download, verification and catch-up progress. Pausing locks
the secret session and terminates both Workers, keeping committed public pages for the next
unlock. Closing the page stops processing. Default Worker liveness timeouts renew only when
progress advances; explicit caller deadlines are unchanged and stalled tasks still time out.
The RPC must retain the pinned block while pages are downloaded. Rebuilding current state can
still require substantial traffic, disk and verification time; it is not a constant-size first sync.

Identity credentials and the independent key each issue both credential purposes. A
receive code (`dfrecv`) serves private transfers and letters. The UI calls the
Fund credential (`dffund`) a **Budget receiving credential**; its help text says that it discloses
and authenticates the heir identity to the funder, which private funding needs to prove the
parent-child relationship and trusted endorsement. A budget receiving credential carries only that
Fund issuer proof and is accepted only for private budgets. Budgets carry no letters, so
funding needs no second code or transaction. Changing the arrangement or family version
preserves the selected child and receive code when still applicable; reselecting the same
child does not reset the form.

Both wallet cards offer **Receive code** and **Receive a budget** as separate entries.
The generated material has a purpose-specific title, copy action and share hint; there
is no type dropdown. Budget forms ask for a budget receiving credential, while transfer
and letter forms ask for a receive code. A mismatched purpose is explained before the
user can prepare a transaction.

The locked page shows the unlock form; private letters appear in the unlocked workspace.
The task rail lists Private letters below Child budgets, with separate
Write a letter and Inbox entries that open in the shared task area. Entering the inbox reads
letters once; its refresh button explicitly reads again. Letters are standalone and take the
recipient's receive code.
`VITE_SHIELDED_STATE_READ_MODE` controls the read strategy at build time: `rebuild` keeps the
existing local reconstruction behavior, and `chain` opts into direct chain paths. Missing,
blank or unrecognized values use `rebuild`. Restart the dev server or rebuild the frontend
after changing this variable. The page has no read-mode switch, and old browser preferences
cannot override the deployment setting. While actual public-state synchronization is active,
a compact status appears in the wallet overview's header. Its collapsed details show each
authorization and lineage phase and count separately; the floating details do not move the
wallet cards or task forms. Completed downloads still require local verification. The status
disappears once synchronization completes, even if proof generation or transaction work continues.
Initial balance reads show placeholders and a loading label; refreshes retain the last verified
amounts with an updating label until the new wallet state is ready. Pausing synchronization
still locks the session and clears both Workers, and is disabled during wallet requests and
transaction submission or confirmation. Both read modes use actual synchronization events
to decide whether to show progress.
The mode is carried through recovery, receive-code creation (including convenient recipient
codes), letters, funding, claims, receive presentations and revocation. Stale results and previews
from another mode cannot be reused.

In chain mode, `loadTargetedLineageSnapshot` verifies the configured Reader, family and
lineage index at the snapshot block. It requests `listVersionLinks`, `listChildren` and
`listTrustedEndorsers` from the Reader in windows of up to 200. The first page supplies
the total. Relationship reads omit NFT statistics and submitter details. The Worker
checks page lengths, offsets and totals and rejects incomplete scans.
It reuses parent records, deduplicates child references and calls `getVersionLinks` for
missing relationships. `getLineageEndorsement` returns the family and indexed versions
together for comparison. The Worker still checks the index's parent openings, digests
and Merkle paths locally. Rebuild mode never sends those targeted requests.
Unspecified parent-version references (version zero) remain eligible candidates, and a co-parent
need not have a registered record. Each leaf and physical slot is checked against the paired
roots at one fixed block. Per-request limits fail explicitly, without accepting incomplete
eligibility data. `loadShieldedIdentityAuthorizationWitness` similarly reads `getCounterProof(alias)`,
checks the checkpoint, recomputes the member/non-member path, and rechecks block hash and scope.
Missing or invalid paths reject the operation; they never imply counter zero.

These optional direct calls disclose queried people, endorsers, leaf indices and authorization
aliases to the RPC operator, even though `eth_call` is not a published transaction. Default
reconstruction keeps those target selections local; the RPC can still observe IP addresses,
connection timing and the public contracts/events being downloaded. Neither mode provides
absolute network anonymity. Identity secrets and view keys remain local. Both modes use RPC
reads without transaction gas; changing the read mode does not change on-chain write fees.

The Worker prepares owner authority with `prepareShieldedIdentityCounterAuthorization`. Its
six public signals are `[authNullifier, chainId, consumer, aliasR, oldCounter, newCounter]`; the
proof binds identity ownership, scope and the exact counter increment without tree roots or
paths. The Worker submits the five arguments
`incrementCounter(authNullifier, aliasR, oldCounter, newCounter, proof)`. The contract checks the
live counter and computes the actual updated root from stored nodes. Different identities'
updates do not invalidate each other's prepared owner proofs; same-identity counter conflicts
still fail. The old global-tree owner-proof APIs are removed. Their replacement circuit and
development proving/verifying artifacts share the six-signal statement.

The 15-minute checkpoint retirement rules remain in force. Both reconstruction and chain-path
readers support authorization paths through depth 64. Distinct aliases with identical low 64 bits
cannot both be inserted; this separate capacity limit rejects without modifying state. The
project is unpublished and retains no old authorization ABI or deployed-state migration path.

The asset session reuses its provider and clears it when locked. Credentials, receive codes,
selected interests and decrypted notes are excluded from the public database; paths are transient.
Browser quotas or eviction can require a new global download. Shielded ciphertext discovery, pool
nullifier scans and letter recovery retain their own history costs. Chain storage, path-update
gas and permanent checkpoint history still need separate capacity planning; neither read mode
establishes practical capacity for one hundred million distinct identities. The repeatable
`node scripts/benchmark-public-state.mjs 1000,10000,50000` measures local tree construction,
structural clones and raw path/index access, excluding RPC, browser storage and proof costs.

See the [independent-key specification](shielded-independent-key-spec.md), [contract interfaces](contracts.md#shielded-inheritance-contracts) and [circuit specification](zk-proofs.md#shielded-inheritance-circuits) for precise protocol definitions and their verification boundaries.

### Workers (crypto, ZK and asset sessions)

Heavy and sensitive computation runs off the main thread:

- Worker entries: `frontend/src/workers/crypto.worker.ts`, `frontend/src/workers/zk.worker.ts`, `frontend/src/workers/shieldedAsset.worker.ts`
- Main-thread clients: `frontend/src/shared/workers/cryptoWorkerClient.ts`, `frontend/src/shared/workers/zkWorkerClient.ts`, `frontend/src/shared/workers/shieldedAssetWorkerClient.ts`
- Worker-safe logic: `frontend/src/shared/crypto/`, `frontend/src/shared/zk/`, and
  `packages/protocol-core/`

The general crypto and ZK Workers remain stateless between requests. Identity/file Argon2id,
Identity derivation and proof generation execute through these boundaries.
The crypto client serializes all jobs, including calls from transaction flows. Foreground
jobs take priority over, and may preempt, an automatic empty-passphrase job. A request's cancellation
only stops that request; unrelated queued calls remain available. Do not add a password-fingerprint cache or retain passphrases, salts, derived
secrets, keys, content digests, or witnesses in these general Workers' state.

The asset Worker deliberately owns an ephemeral secret session through
`ShieldedAssetSession`: an independent credentials handle and independent-key identity secret,
optional identity proof material, one independent key root, derived keys,
per-slot/pool snapshots and prepared witnesses. It serializes its mutation queue and runs
asset recovery, code generation/verification and proving inside that boundary. React uses
`ShieldedAssetSessionState` and public wallet/action DTOs only. Identity credentials, raw
signatures, recovery words and Shielded Keys cross directly from transient
uncontrolled inputs to the Worker, then are cleared. Explicit secret exports are
briefly displayed in uncontrolled DOM fields; words/keys never enter React
state/props, persisted storage, logs or ordinary session DTOs. Clearing secret
inputs, locking or changing scope clears displayed material. Do not persist
private openings or return them as display data.
Lock/cancel/timeout terminates the entire asset Worker, rejects its pending calls and ignores
late responses. See [the key/recovery specification](shielded-independent-key-spec.md) and
`frontend/src/workers/shieldedAssetSession.test.ts` for the recovery gates and DTO boundaries.

The most common worker crash is accidentally pulling React or DOM code into the worker bundle via a
transitive import. If a worker breaks after a refactor, check the new import graph under
`shared/crypto`, `shared/zk`, and `packages/protocol-core` first.

### On-chain integration

- Contract ABIs live in `frontend/src/abi/` and are copied from Hardhat build output by `frontend/scripts/sync-abi.mjs`. The script runs automatically in `npm run dev` and `npm run build`. It keeps only each contract's ABI and identity: bytecode carries a metadata hash that depends on which sources were compiled together, so it stays in the root `artifacts/`.
- Providers and contract instances are constructed in `frontend/src/shared/clients/`.
- Tree gateways capture the contract and scoped cache together during the same render. Their cache handle is stable within a scope and replaced on scope changes, so late old-network work cannot write into the new-network cache.
- RPC URL plus the DeepFamilyReader module entry address come from `VITE_*` env vars; main and token addresses are derived on startup.
- If the frontend breaks after a Solidity interface change, re-run dev/build or `node frontend/scripts/sync-abi.mjs` directly.

## Configuration

The frontend reads configuration from `frontend/.env` and `frontend/.env.local` (local override). See `frontend/.env.example` for the authoritative list.

**Required**

```bash
VITE_RPC_URL=...
VITE_READER_ADDRESS=...   # DeepFamilyReader entry address
VITE_ROOT_PERSON_HASH=...
VITE_ROOT_VERSION_INDEX=...
```

**Commonly used optional vars**

| Variable                                                                             | Purpose                                                                    |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `VITE_ROOT_PERSON_HASH_<LANG>`, `VITE_ROOT_VERSION_INDEX_<LANG>`                     | Per-language root overrides (e.g. `_EN`, `_ZH`)                            |
| `VITE_DF_HARD_NODE_LIMIT`                                                            | Cap tree node count for public/low-budget RPCs                             |
| `VITE_DF_*_TTL_MS`, `VITE_DF_QUERY_PAGE_LIMIT`                                       | Query cache tuning                                                         |
| `VITE_USE_INDEXEDDB_CACHE`                                                           | Save the last complete tree in IndexedDB and show it first next time       |
| `VITE_SHOW_DEBUG`                                                                    | Enable debug UI (tree debug panel, etc.)                                   |
| `VITE_SHOW_TRUSTED_SOURCE_FILTER_TOGGLE`                                             | Show trusted-source filter toggle (on by default; `0` forces filtering on) |
| `VITE_SHIELDED_POOL_FACTORY_ADDRESS`, `VITE_SHIELDED_POOL_FACTORY_ADDRESS_<chainId>` | Canonical multi-asset pool factory for `/inheritance`                      |

### Local auto-config

For a local Hardhat stack you normally do not edit addresses by hand:

```bash
npm run frontend:config    # repo root, or `npm run config:local` inside frontend/
```

This reads `deployments/localhost/` and writes `frontend/.env.local`, including per-language root variants.

## Development Commands

### Day-to-day (from repo root)

```bash
npm run frontend:dev        # Vite dev server (auto ABI sync)
npm run frontend:build      # Production build
npm run frontend:preview    # Serve the built bundle
npm run check:fast          # Commit hook and CI: static checks and negative guard fixtures
npm run frontend:check      # lint + source-rules + typecheck + locales + XSS scan + build + vitest
npm run check:integration   # Contract/frontend suites, real proofs, CSP and local browser acceptance
npm run check               # Fast + circuits + integration + Solidity static analysis
```

The commit hook and the first CI job both run `check:fast`, which needs neither downloaded proving files nor Python. `scripts/check.mjs` defines the profiles used by local commands and CI. Full checks require the pinned Circom compiler, Powers of Tau, matching proving files and the Python analyzer environment described in `contract-security-checks.md`. Failed profiles stop at the first failed command and record completed coverage and the working-tree state in `test-results/checks/`.

`npm run browser:check --workspace deepfamily-frontend` deploys an isolated, in-process local EVM, builds a separate production bundle and drives the real pages with synthetic identities and a controlled injected wallet. It checks adding a version and reading it after reload, native deposit/funding/claim, claim replay rejection, and account/network changes while a wallet request is pending. It uses the committed real verifiers and matching proving files; it does not connect to an external chain or reuse local deployments. Reports, screenshots and Playwright traces are saved in `test-results/browser-acceptance/`; `BROWSER_ACCEPTANCE_VIDEO=1` also records videos. Chrome is the default, with `BROWSER_ACCEPTANCE_EXECUTABLE_PATH` and `BROWSER_ACCEPTANCE_CHROME_CHANNEL` available for other installations. CSP scans save separate screenshots and traces in `frontend/.csp-scan/evidence/`. CI retains these artifacts on success and failure.

The same check opens a fresh browser against a build with the suite list set to `[2, 1]`
and the same derivation rules. A new user gets the suite-2 reference hash and issues a
budget receiving credential for it. Unlock recovers both a registered suite-1 identity
(0.003 ETH available and 0.006 ETH of budget) and an unregistered suite-1 wallet with
0.02 ETH deposited using the original frontend. A person with two suite-1 versions can create
a separate record using the upgraded default, then explicitly select suite 1 to append a
third version to their original record. A suite-2 child can reference a registered suite-1
father and a suite-1 mother known only from her wallet. A parent referenced only in an old
record can create their first version at that original hash. The check also selects a suite-1
parent known only off-chain and verifies the new child reference. When one set of credentials
has a suite-2 registration and an unregistered suite-1 deposit, the wallet recovers the
chosen balance and Add Version writes to the selected person hash. The upgraded
frontend also mints the original suite-1 record's second version and the suite-2
record's first version using the same credentials. The check reads the proof's
suite commitment from each mined transaction and verifies the token's person
hash, record version and owner on chain.

Verification reports live under `test-results/`, separate from Hardhat's `artifacts/`: a full Hardhat build prunes non-contract JSON directories there, and `hardhat clean` removes the entire directory. Each check overwrites its previous local report; browser acceptance also replaces its screenshots and traces. Copy a run elsewhere before rerunning if it needs to be kept.

### Full local stack (contracts + UI)

```bash
npm run dev:all
```

This starts a Hardhat node, checks the complete ZK artifact bundle (13 Circom circuits, including three receive presentations), deploys the complete system with one token and lineage index, seeds demo data, generates `frontend/.env.local`, and starts the Vite dev server. For step-by-step control, use `dev:node`, `dev:deploy`, `dev:fund`, `dev:seed`, `frontend:config`, and `frontend:dev` in that order.

### Inside `frontend/`

Install dependencies once from the repository root before running workspace-local commands.

```bash
npm run dev
npm run build
npm run preview
npm run lint
npm run test                 # vitest
npx tsc --noEmit -p tsconfig.json
```

### Locales

```bash
npm run locales:check --workspace deepfamily-frontend  # compare keys + unused-key usage scan
```

Run this after adding or removing i18n keys. `frontend:check` includes it automatically.
Translations live under `frontend/src/locales/`.

## Testing

- Framework: **Vitest** + `@testing-library/react` (jsdom environment).
- Test files sit next to source, named `*.test.ts` / `*.test.tsx`.
- Keep tests at the layer where the behavior lives: render tests for components, pure unit tests for `shared/lib` and domain selectors, integration tests for pages only when the behavior spans multiple domains.
- Test general Worker-safe logic under `shared/crypto` / `shared/zk` directly, and mock clients at the component boundary. Test the stateful asset session through `ShieldedAssetSession` with real key derivation and mnemonic/Key codecs plus mocked chain/proof boundaries; test client termination and late-result rejection separately.

## ZK Artifacts

Proof workflows load public artifacts at runtime:

- Inputs: `.wasm`, `.zkey`, `.vkey.json`, and the shared `shielded/receive-link-keys.json` for receive presentations
- Local location: `frontend/public/zk/` (served as `/zk/…` by the dev server); verification keys and the small receive-link key file are committed; the proving files and their Brotli copies are not, and `npm run zk:assets:fetch` installs the raw proving files, decoding valid local copies first and downloading the rest from R2
- Builds: proving files come from `<VITE_ZK_ASSET_BASE_URL>/<sha256>/<file name>.br`, which is every file for a build from a fresh checkout such as Cloudflare Pages; a local `.br` copy that decodes to its pinned digest is instead served from the site's own `/zk` with `Content-Encoding: br` declared in `_headers`, falling back to R2 if it arrives still encoded or stale. Native fetch decompresses either before the loader checks the original manifest digests embedded at build time (`shared/zk/zkAssets.ts`); `.vkey.json` stays same-origin
- Compression: `npm run zk:assets:compress` writes the adjacent `.br` copies at Brotli quality 5 (they stay out of Git); `npm run zk:assets:publish` does the same and reports sizes before uploading
- Circuit catalog: 2 identity/disclosure circuits plus 13 shielded circuits, 15 in total
- Generation and verification details: see [zk-proofs.md](zk-proofs.md)

If proof generation or verification fails in dev, first confirm the expected files exist in `public/zk/` (run `npm run zk:assets:fetch`). For a remote build, publish the refreshed files with `npm run zk:assets:publish` before deployment. If the site's `/zk/*.br` responses lack `Content-Encoding: br`, every proving file is downloaded twice: once from the site and again from R2. On HTTP 404, run `npm run zk:assets:publish` for the current manifests. On a digest mismatch, check the served bytes and ensure the object has `Content-Encoding: br` and the original WASM or binary content type.

The payer loads one presentation's WASM and zkey, with uncompressed sizes of 13.56 MiB for receive operations
or 13.69 MiB for Fund. The roughly 17 KiB linking key file is shared; its digest and
both fixed on-chain verifiers are pinned by the shielded manifest's `linkKeys`. Browsers
do not fetch R1CS files. Submitted linked proofs are 1,184 bytes for receive operations
and 1,216 bytes for Fund, with eleven public signals and ciphertext counted separately. See [private letters](private-letters.md#browser-artifacts) for exact sizes.

Brotli reduces network transfer; the prover receives the same decoded bytes and uses the same
memory and constraints. The circuit manifests, contract verifiers and submitted proofs are unchanged.
The Story Archive uses gzip for public story records.

## Relationship versions

Add Version derives identity material in the browser, checks the relationship hash for duplicates,
generates the four-signal proof and reviews gas and fees. The transaction submits the proof,
public signals and two parent version indices. A zero index leaves the parent version unspecified.

Confirmation reads the relationship at the receipt block. The family tree reloads from
relationship references. Public names and biographies come from NFTs. Minting and inheritance
read the identity suite from the lineage index.

## Security

- Passphrases and cryptographic working material must not be placed in React state/props or
  persistent storage. Pass them directly to a Worker/service and clear them as soon as possible.
- CSP is strict in preview/production: `frontend/src/shared/config/contentSecurityPolicy.ts` builds
  it and always enforces it, and CI fails on any violation `csp:scan` sees. The dev server only
  reports violations.
- Security commands (from repo root):

  ```bash
  npm run security:audit       # dependency audit (root + frontend, including development tools)
  npm run security:xss-scan    # TypeScript AST XSS sink check; symlinks fail closed
  ```

- From `frontend/`: `npm run csp:scan` builds into `.csp-scan/dist` with proving files on the
  preview origin, serves that build under the production headers, visits every route, and runs the crypto and ZK workers on the
  golden vector (identity derivation and a receive-code proof). CI fails on any
  violation or broken worker flow. It runs the Google Chrome installed on the machine and reads
  its options from the command line only, never from `.env` files, for example
  `CSP_SCAN_SKIP_BUILD=1 npm run csp:scan`:

  | Variable                                              | Effect                                                                         |
  | ----------------------------------------------------- | ------------------------------------------------------------------------------ |
  | `CSP_SCAN_FAIL_ON_REPORT=1`                           | Exit non-zero on any violation (CI sets it)                                    |
  | `CSP_SCAN_SKIP_BUILD=1`                               | Reuse `.csp-scan/dist`; enough when only the CSP configuration changed         |
  | `CSP_SCAN_WORKERS=0`                                  | Skip the worker flows, for example without local proving files                 |
  | `CSP_SCAN_EXECUTABLE_PATH`, `CSP_SCAN_CHROME_CHANNEL` | Another browser binary, or a Playwright channel such as `chromium` or `msedge` |
  | `CSP_SCAN_HEADLESS=0`                                 | Show the browser window                                                        |
  | `CSP_SCAN_MODE=dev`                                   | Scan the dev server, whose policy only reports                                 |
  | `CSP_SCAN_HOST`, `CSP_SCAN_PORT`, `CSP_SCAN_BASE_URL` | Where the scanned server listens                                               |
  | `CSP_SCAN_STYLE_ATTR_PROBE=1`                         | Set inline styles on purpose to show `style-src-attr` blocks them (debugging)  |

See [frontend-security.md](frontend-security.md) for the threat model, CSP guidance, and detailed handling rules.

## Recipes

### Add a new page

1. Create `frontend/src/pages/MyPage.tsx` and register the route in `frontend/src/app/router.tsx`.
2. Import data/actions from the relevant `domains/*` module. If the logic does not yet exist, add it to that domain — not to the page file.
3. Add a test under `pages/MyPage.test.tsx` for user-visible behavior that spans domains. Leave unit coverage for the domain layer.
4. Add any new i18n keys under `src/locales/<lang>/…` and run `npm run frontend:check` or the focused `npm run locales:check --workspace deepfamily-frontend`.

### Add a new tree view

1. Implement a Layout strategy under `domains/tree/ui/layout/` (pure geometry).
2. Implement a Renderer under `domains/tree/ui/renderers/` consuming `useFamilyTreeViewModel` output.
3. Register the new view in `ViewModeSwitch` and the view container. Do not duplicate ViewModel logic.

### Add a new env var

1. Document it in `frontend/.env.example` with a short comment.
2. Read it through `shared/config/` — do not sprinkle `import.meta.env` across the codebase.
3. If it controls an origin the app fetches from (an RPC or asset host), update the CSP configuration and re-run `csp:scan`.

## Troubleshooting

| Symptom                         | First thing to check                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| "Network Error" / read failures | `VITE_RPC_URL`, `VITE_READER_ADDRESS` (DeepFamilyReader), and that the node is reachable    |
| ABI mismatch / missing methods  | Run `npm run sync:abi --workspace deepfamily-frontend` (or restart `frontend:dev`)            |
| Proof generation fails          | Confirm `/zk/*` artifacts exist and match the deployed verifier version                     |
| Worker crashes on import        | A React/DOM import leaked into `shared/crypto` or `shared/zk` — inspect the import graph    |
| Stale tree/query data           | Clear IndexedDB (`VITE_USE_INDEXEDDB_CACHE=1`) or toggle it off for a run                   |
| Root node not found             | Verify `VITE_ROOT_PERSON_HASH` / `VITE_ROOT_VERSION_INDEX` (or their per-language variants) |

## Archive V1 reads and writes

The frontend reads named BlobRef and StoryRecordRef fields and verifies complete segmented bytecode via `protocol-core` before decoding. Story content uses exact canonical DFS1 bytes; unknown schemas remain verified raw records. Story submissions require successful full-call gas estimation and a 20% integer-ceiling buffer within network limits. The confirmation preview exposes bytes, segment count, gas and fees. See the [protocol release manifest](../protocol-release-manifest.json) for the frozen protocol rules.

Story records carry an optional user-entered title, encoded as a string in every DFS1 payload.
The composer presents title, classification, content and attachment in that order. Titles are
included in payload hashes and verified on readback. Directories, record lists and search use the
title when it contains non-whitespace text, otherwise the localized classification label.
The initial mint biography supports its own `storyTitle` and falls back to the localized biography
label when untitled. Display fallbacks do not modify the archived title or the record index.

Story edit links and the editor use fresh `ownerOf` and Archive seal-state reads from the configured
network. Only the connected NFT owner on that network can append or seal. Direct editor URLs stay
read-only for other visitors, pending lookups and read failures. Access refreshes on NFT transfers,
sealing and window focus; submissions recheck it before signing. Pending previews are bound to the
original token, contract, network and wallet, and token/config changes reset the editor's draft.

Claim proving automatically uses `shielded_claim_32` when both compact qualification paths have at most 32 siblings, and the existing 64-level `shielded_claim_64` otherwise. Only the selected WASM/zkey pair is downloaded and cached. Both variants use the same roots, checkpoint and fourteen public signals; trimming the zero-padded witness does not change the prepared transaction.
