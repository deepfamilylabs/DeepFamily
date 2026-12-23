# ML-KEM-1024 receive research (not production)

Based on DeepFamily dev commit `88b72b7eb7965f26da05152afcbe50307c7dcf7e`.
This isolated package does not participate in DeepFamily's root npm workspaces, artifacts,
contracts, circuits, or production release. No real account, identity, wallet, or key should
ever be used. It is a compatibility/CPU experiment, not a receive-encryption implementation.

## Run

```sh
cd research/pq-receive-v2
npm ci --ignore-scripts
./fetch-vectors.sh
npm test
npm run browser
```

Open the printed loopback address in a browser, then Run checks.
The server binds only to loopback; the page uses synthetic data and an isolated pinned JS library.
Use a recent Chromium supporting the ML-KEM WebCrypto API. If the API is unavailable,
the harness explicitly reports that fact; JS tests still run. The native tests were designed
for Node 24+ with ML-KEM WebCrypto support. Node 22 is the project's existing minimum;
this experiment does not change it.

## What it tests

- NIST ACVP public sample vectors for ML-KEM-1024: 25 deterministic key generation
  (both packed keys), 25 deterministic encapsulation (ciphertext and shared secret),
  10 decapsulation (including implicit rejection outputs).
- Deterministic recovery and native/JS interoperability, 50 randomized encapsulations
  in each direction, when native WebCrypto supports the required API.
- CPU-only JS decapsulation across 10,000 synthetic records (100 intended for one
  restored synthetic key), three repeated scans. The equality check uses the known
  generated shared secret as a test oracle, not a recipient-discovery protocol.
- Public-key and ciphertext size. Timings omit AEAD, network, proofs, indexing,
  archive reads, mobile thermals, and real wallet recovery.

The sample files are fetched from the NIST ACVP Server repository and accepted only
when their exact SHA-256 hashes match the previously observed sample set. If upstream
changes, this script fails rather than silently accepting another revision.

## Boundaries

No full ACVP certification, independent audit, side-channel evaluation, anonymous
KEM/envelope proof, production key derivation, HPKE construction, PQ credential or
Groth16 migration is claimed. An independent review must establish security of the
full receive protocol, including binding, recipient anonymity even given public keys,
version/downgrade policy, root entropy, and authenticated recovery. Do not use this
package as a wallet or introduce its dependency to the production lockfile without review.

## First measured results (2026-12-23)

- Node 24.24.0 / OpenSSL 3.5.10: 60 public sample cases passed; native-to-JS and
  JS-to-native 50 each, deterministic key recovery matched. JS KEM-only scan
  11.016 / 11.058 / 12.628 s (100 intended out of 10,000).
- Headless Chromium 158.0.8127.0 on Linux: same 60 public sample cases and
  50+50 interoperable random encapsulations passed. Recovered the identical key.
  JS scan 16.121 / 16.642 / 16.543 s; native scan 0.413 / 0.432 / 0.400 s;
  100 intended records matched on each run. Browser test was driven with
  Playwright Core 1.60.0 using a pinned Chromium 158.0.1 test binary and local
  HTTP requests fulfilled from the isolated test directory.
- The 0.413 s native and 16.543 s JS medians are KEM-only measurements. They
  are not comparable to end-to-end wallet recovery or prior AES-GCM fixture timing.
  No Android/iOS/Safari/Firefox device was tested.

## Receive V2 envelope research

See [RECEIVE-V2-DRAFT.md](./RECEIVE-V2-DRAFT.md) for the threat model, candidate
suite, explicit non-goals, proof migration boundaries, and future acceptance
requirements. Run `./fetch-vectors.sh`, then `npm run test:envelope`, or open
`/envelope.html` at the loopback server. No real wallet root should be entered.

2026-12-23 results, independently run under Node 24.24.0 and headless Chromium
158.0.8127.0 (Playwright Core 1.60.0 with pinned Chromium 158.0.1 test binary):

- Pure ML-KEM-1024/HKDF-SHA384/AES-256-GCM: from the published serialized
  recipient seed, all 10 seal and 10 open vectors plus five sender/receiver
  exporter pairs pass against IETF draft-ietf-hpke-pq-05 A.3's JSON vectors.
  Library `deriveKeyPair(ikmR)` did **not** match the draft vector; the pinned
  package uses raw seed rather than labeled derivation. This is a release
  blocker for claiming complete draft compatibility, not an ignored test.
- Hybrid MLKEM1024-P384: the A.6 public-key, deterministic encapsulation and
  decapsulation values match at KEM level only. No hybrid HPKE envelope or
  quantum receiver-anonymity claim.
- Experimental pure HPKE envelope: regenerate from a synthetic backed-up
  root, reject the wrong root, reject 13 context/frame modifications, scan
  and authenticate 100 synthetic records (10 owned/90 unrelated), ensure
  repeated encryption differs and payload snapshot survives caller mutation.
  128-byte fixture payload produced a 1755-byte envelope. Read-only restoration
  of a valid historical record works. This does not enforce on-chain replay,
  owner commitment, proof acceptance or full recipient privacy.

The `@hpke/core@1.9.0` and experimental `@hpke/ml-kem@0.3.1` packages
are pinned solely inside this research directory. Neither the earlier
native-KEM speed result nor the current JS-based HPKE fixture is a mobile
benchmark or proof of end-to-end privacy. No changes to the production
protocol or production dependency tree.
