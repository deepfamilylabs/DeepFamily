# Frontend Security Guide

## Relationship registration

Add Version derives identity secrets from the person's and parents' credentials in a local Worker.
The proof binds the commitments to the submitting wallet. The transaction permanently records the
person hash, parent hashes, version references, submitter and timestamp. The version's identity
suite is publicly readable through the lineage index.

Anyone who knows or guesses identity fields can test passphrases offline by comparing person
hashes. Empty and weak passphrases are easier to guess. Identity derivation still runs Argon2id
with an empty passphrase.

## NFT disclosure

Unlock and proof generation run locally. Construct the public profile with `buildMintProfile`
before simulation, gas estimation or submission. Masked fields must use empty strings, zero
or false throughout the RPC request. A reverted transaction can still expose its input.
Previously disclosed fields remain public across tokens. The person hash, wallet, version
and token ID still link mints even with a zero mask.

Review the public preview separately for the nickname, portrait and biography. Text and
visible image content can identify a person even when all identity fields are hidden.
Only the processed JPEG is sent. The proof checks registration consistency and binds
the public submission. It cannot independently verify contributor-supplied claims.

## Secret handling

Keep credentials in uncontrolled inputs and pass them directly to the owning Worker. Clear inputs
after proof preparation and discard salt buffers, derived secrets and private witnesses when their
jobs end. Tree snapshots contain public relationship and NFT data. An uncertain RPC result can
preserve the exact proof and public submission data for reconciliation.

Full names and passphrases trim leading and trailing Unicode 17 White_Space and preserve interior
characters. Malformed surrogates are rejected. Independent asset keys derive from a separate
credential secret and a backed-up root. Funds and private letters use their own encryption paths.

## Content Security Policy

- Keep `script-src` free of `'unsafe-inline'` and keep preview/production free of `'unsafe-eval'`.
  Code that probes for eval, such as Zod's JIT, must be switched off before it first runs.
- Restrict `connect-src` to reviewed RPC and other required public-resource origins, and only to
  origins the app actually loads. The local chain is allowed only in builds that name its reader.
- Preview/production block inline style attributes (`style-src-attr 'none'`). React's `style`
  props go through the CSSOM, which the directive does not govern.
- Preview and production always enforce the policy. Discover a missing source on the dev server,
  whose policy is report-only, and with `csp:scan`, which CI runs on every change.
- The production scan supplies receive-code chain context and expiry through a controlled
  same-origin RPC fixture. It proves and verifies credentials in the ZK and asset Workers, then
  generates a real receive presentation and LinkG16 proof in the asset Worker. Independent
  verification binds the proof to the returned ciphertext and rejects operation or hash changes.
  This exercises the built Worker bundles under the production policy without a live deployment.
- Production sends HSTS (`max-age=31536000`) for the site's own host. Without it, the first
  plain-http request can be intercepted and the CSP stripped along with the rest of the response.
  `includeSubDomains` and `preload` stay off: they would bind every subdomain, including
  the proving-file host, and browsers keep either for months after it is withdrawn.
- `Cross-Origin-Opener-Policy: same-origin-allow-popups` cuts the handle a cross-origin page
  keeps after opening the site, so it cannot later navigate the tab to a look-alike. Windows the
  site opens itself keep their handle.
- Trusted Types run report-only (`require-trusted-types-for 'script'; trusted-types default`).
  The page and the ZK worker install a `default` policy that admits same-origin script URLs only
  (`frontend/src/shared/workers/trustedWorkerUrls.ts`), so ordinary use reports nothing; any other
  string reaching a script or HTML sink is reported. Move the directives into the enforced policy
  once production reports none.
- Violation reports go to `functions/__csp-report.ts`, which logs URLs only up to their origin
  (a document keeps its path): a blocked RPC URL can carry an API key in its path or query.
- CSP reduces the chance and reach of injection; it does not protect input or IndexedDB plaintext
  after arbitrary same-origin JavaScript executes.

## Logging and Error Hygiene

- Sanitize errors at the Worker/service boundary and expose only a small non-sensitive shape such
  as `{ name, message, code }`.
- Never log passphrases, plaintext metadata, identity material, keys, proofs, or intermediate
  buffers.
- Do not distinguish wrong-passphrase failures in a way that leaks decrypted structure. Detailed
  protocol errors may be useful in development tests, but production UI should remain generic.

## Dependency Governance and Workers

- Keep `package-lock.json` committed and review crypto, compression, ZK, and serialization changes
  as protocol-sensitive updates.
- Run `npm run security:audit`, `npm run security:xss-scan`, and the frontend CSP scan before a
  release.
  Use `npm run security:audit -- --scope prod` to check runtime dependencies only; the default includes development tools.
- Keep Worker code free of React, DOM, `window`, and browser-storage dependencies. Workers reduce
  UI blocking and accidental React-state exposure, but do not form a security boundary against XSS.
- Only public ZK artifacts (`.wasm`, `.zkey`, `.vkey.json`) are candidates for ordinary asset
  caching. Validate their release-manifest hashes and fetch origins.
