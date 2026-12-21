import assert from "node:assert/strict";
import { expect } from "chai";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  fetchWithRetry,
  listServableBrotliAssets,
  listZkPublicAssets,
} from "../lib/zkPublicAssets.js";
import { configuredZkAssetBaseUrl, fetchZkAssets } from "../scripts/fetch-zk-assets.mjs";
import { ensurePublishedZkAssets, publishZkAssets } from "../scripts/publish-zk-assets.mjs";
import { compressZkAssets } from "../scripts/compress-zk-assets.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const BYTES = {
  "frontend/public/zk/identity/person_commitment.wasm": Buffer.from("core-wasm"),
  "frontend/public/zk/identity/person_commitment_final.zkey": Buffer.from("core-zkey"),
  "frontend/public/zk/shielded/shielded_claim_64.wasm": Buffer.from("claim-wasm"),
  "frontend/public/zk/shielded/shielded_claim_64_final.zkey": Buffer.from("claim-zkey"),
};
const digest = (file) => sha256(BYTES[`frontend/public/zk/${file}`]);
const CREDENTIALS = {
  R2_ACCOUNT_ID: "account",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET: "bucket",
};

describe("ZK public proving assets", function () {
  let root;
  beforeEach(function () {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-zk-assets-"));
    fs.mkdirSync(path.join(root, "circuits"));
    fs.writeFileSync(
      path.join(root, "circuits/zk-artifacts-manifest.json"),
      JSON.stringify({
        circuits: {
          person_commitment: {
            wasmSha256: digest("identity/person_commitment.wasm"),
            zkeySha256: digest("identity/person_commitment_final.zkey"),
          },
        },
      }),
    );
    fs.writeFileSync(
      path.join(root, "circuits/shielded-development-manifest.json"),
      JSON.stringify({
        circuits: {
          claim: {
            source: "shielded_claim_64",
            wasmSha256: digest("shielded/shielded_claim_64.wasm"),
            zkeySha256: digest("shielded/shielded_claim_64_final.zkey"),
          },
        },
      }),
    );
  });
  afterEach(function () {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const writeLocal = (file, bytes = BYTES[file]) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), bytes);
  };
  const serve =
    (requests, bytesFor = (file) => BYTES[file]) =>
    async (url) => {
      requests.push(url);
      const asset = listZkPublicAssets(root).find((item) => url.endsWith(`/${item.key}`));
      return asset ? new Response(bytesFor(asset.file)) : new Response("missing", { status: 404 });
    };

  it("lists the WASM and zkey of every manifest circuit by content-addressed key", function () {
    expect(listZkPublicAssets(root)).to.deep.equal([
      {
        path: "/zk/identity/person_commitment.wasm",
        file: "frontend/public/zk/identity/person_commitment.wasm",
        key: `${digest("identity/person_commitment.wasm")}/person_commitment.wasm.br`,
        sha256: digest("identity/person_commitment.wasm"),
      },
      {
        path: "/zk/identity/person_commitment_final.zkey",
        file: "frontend/public/zk/identity/person_commitment_final.zkey",
        key: `${digest("identity/person_commitment_final.zkey")}/person_commitment_final.zkey.br`,
        sha256: digest("identity/person_commitment_final.zkey"),
      },
      {
        path: "/zk/shielded/shielded_claim_64.wasm",
        file: "frontend/public/zk/shielded/shielded_claim_64.wasm",
        key: `${digest("shielded/shielded_claim_64.wasm")}/shielded_claim_64.wasm.br`,
        sha256: digest("shielded/shielded_claim_64.wasm"),
      },
      {
        path: "/zk/shielded/shielded_claim_64_final.zkey",
        file: "frontend/public/zk/shielded/shielded_claim_64_final.zkey",
        key: `${digest("shielded/shielded_claim_64_final.zkey")}/shielded_claim_64_final.zkey.br`,
        sha256: digest("shielded/shielded_claim_64_final.zkey"),
      },
    ]);
  });

  it("prefers the shielded production manifest once it exists", function () {
    fs.writeFileSync(
      path.join(root, "circuits/shielded-production-manifest.json"),
      JSON.stringify({
        circuits: {
          claim: {
            source: "shielded_claim_64",
            wasmSha256: "a".repeat(64),
            zkeySha256: "b".repeat(64),
          },
        },
      }),
    );
    const shielded = listZkPublicAssets(root).filter((asset) => asset.path.includes("/shielded/"));
    expect(shielded.map((asset) => asset.sha256)).to.deep.equal(["a".repeat(64), "b".repeat(64)]);
  });

  it("lists Circom receive presentations through the shared manifest without a separate runtime", function () {
    const file = path.join(root, "circuits/shielded-development-manifest.json");
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    manifest.circuits.receivePresentation = {
      source: "shielded_receive_presentation",
      wasmSha256: "a".repeat(64),
      zkeySha256: "b".repeat(64),
    };
    fs.writeFileSync(file, JSON.stringify(manifest));
    const assets = listZkPublicAssets(root);
    expect(assets.filter((asset) => asset.path.includes("receive_presentation"))).to.have.length(2);
    expect(assets.every((asset) => /\.(wasm|zkey)$/u.test(asset.file))).to.equal(true);
    expect(assets.some((asset) => asset.path.startsWith("/zk/receive/"))).to.equal(false);
  });

  it("downloads only missing or stale files and verifies their digests", async function () {
    writeLocal("frontend/public/zk/identity/person_commitment.wasm");
    writeLocal("frontend/public/zk/identity/person_commitment_final.zkey", Buffer.from("stale"));
    const requests = [];
    const result = await fetchZkAssets({
      root,
      baseUrl: "https://assets.example/",
      fetchImpl: serve(requests),
      log: () => {},
    });
    expect(result).to.deep.equal({ assetCount: 4, restored: 0, downloaded: 3 });
    expect(requests).to.deep.equal([
      `https://assets.example/${digest("identity/person_commitment_final.zkey")}/person_commitment_final.zkey.br`,
      `https://assets.example/${digest("shielded/shielded_claim_64.wasm")}/shielded_claim_64.wasm.br`,
      `https://assets.example/${digest("shielded/shielded_claim_64_final.zkey")}/shielded_claim_64_final.zkey.br`,
    ]);
    for (const [file, bytes] of Object.entries(BYTES)) {
      expect(fs.readFileSync(path.join(root, file))).to.deep.equal(bytes);
    }
  });

  it("keeps displaced files by digest and restores them when switching back offline", async function () {
    for (const file of Object.keys(BYTES)) writeLocal(file);
    const file = "frontend/public/zk/identity/person_commitment_final.zkey";
    const unpublished = Buffer.from("a locally generated key");
    writeLocal(file, unpublished);
    const requests = [];
    const options = {
      root,
      baseUrl: "https://assets.example",
      fetchImpl: serve(requests),
      log: () => {},
    };
    expect((await fetchZkAssets(options)).downloaded).to.equal(1);
    const manifest = path.join(root, "circuits/zk-artifacts-manifest.json");
    const data = JSON.parse(fs.readFileSync(manifest));
    data.circuits.person_commitment.zkeySha256 = sha256(unpublished);
    fs.writeFileSync(manifest, JSON.stringify(data));
    expect((await fetchZkAssets(options)).restored).to.equal(1);
    expect(requests).to.have.length(1);
    expect(fs.readFileSync(path.join(root, file))).to.deep.equal(unpublished);
  });

  it("restores files from local Brotli copies and downloads only the rest", async function () {
    writeLocal(
      "frontend/public/zk/identity/person_commitment.wasm.br",
      brotliCompressSync(BYTES["frontend/public/zk/identity/person_commitment.wasm"]),
    );
    // A stale copy decodes to other bytes and must not be installed.
    writeLocal(
      "frontend/public/zk/identity/person_commitment_final.zkey.br",
      brotliCompressSync(Buffer.from("stale")),
    );
    const requests = [];
    const result = await fetchZkAssets({
      root,
      baseUrl: "https://assets.example",
      fetchImpl: serve(requests),
      log: () => {},
    });
    expect(result).to.deep.equal({ assetCount: 4, restored: 1, downloaded: 3 });
    expect(requests.some((url) => url.endsWith("/person_commitment.wasm.br"))).to.equal(false);
    for (const [file, bytes] of Object.entries(BYTES)) {
      expect(fs.readFileSync(path.join(root, file))).to.deep.equal(bytes);
    }
  });

  it("serves only local copies that decode to their digest within the asset limit", function () {
    const claimZkey = "frontend/public/zk/shielded/shielded_claim_64_final.zkey";
    writeLocal(
      "frontend/public/zk/identity/person_commitment.wasm.br",
      brotliCompressSync(BYTES["frontend/public/zk/identity/person_commitment.wasm"]),
    );
    writeLocal(
      "frontend/public/zk/identity/person_commitment_final.zkey.br",
      brotliCompressSync(Buffer.from("stale")),
    );
    writeLocal("frontend/public/zk/shielded/shielded_claim_64.wasm.br", Buffer.from("not brotli"));
    writeLocal(`${claimZkey}.br`, brotliCompressSync(BYTES[claimZkey]));
    expect(listServableBrotliAssets(root)).to.deep.equal({
      served: ["/zk/identity/person_commitment.wasm", "/zk/shielded/shielded_claim_64_final.zkey"],
      unusable: [
        "frontend/public/zk/identity/person_commitment_final.zkey.br",
        "frontend/public/zk/shielded/shielded_claim_64.wasm.br",
      ],
    });
    // The Pages asset limit applies to each local copy itself.
    expect(listServableBrotliAssets(root, 0).served).to.deep.equal([]);
  });

  describe("asset host", function () {
    let saved;
    beforeEach(function () {
      saved = process.env.VITE_ZK_ASSET_BASE_URL;
      delete process.env.VITE_ZK_ASSET_BASE_URL;
    });
    afterEach(function () {
      if (saved === undefined) delete process.env.VITE_ZK_ASSET_BASE_URL;
      else process.env.VITE_ZK_ASSET_BASE_URL = saved;
    });

    it("reads VITE_ZK_ASSET_BASE_URL the way the build does, the environment first", function () {
      fs.mkdirSync(path.join(root, "frontend"));
      fs.writeFileSync(
        path.join(root, "frontend/.env.local"),
        "VITE_ZK_ASSET_BASE_URL=https://local.example\n",
      );
      expect(configuredZkAssetBaseUrl(root)).to.equal("https://local.example");

      process.env.VITE_ZK_ASSET_BASE_URL = "https://ci.example";
      expect(configuredZkAssetBaseUrl(root)).to.equal("https://ci.example");
    });

    it("names no host of its own", async function () {
      expect(() => configuredZkAssetBaseUrl(root)).to.throw(/VITE_ZK_ASSET_BASE_URL is not set/);
      let error;
      try {
        await fetchZkAssets({ root, fetchImpl: async () => expect.fail("nothing to fetch from") });
      } catch (caught) {
        error = caught;
      }
      expect(error?.message).to.match(/VITE_ZK_ASSET_BASE_URL is not set/);
    });

    it("needs no asset host when every local copy is current", async function () {
      for (const [file, bytes] of Object.entries(BYTES))
        writeLocal(`${file}.br`, brotliCompressSync(bytes));
      const result = await fetchZkAssets({
        root,
        fetchImpl: async () => expect.fail("nothing to fetch from"),
        log: () => {},
      });
      expect(result).to.deep.equal({ assetCount: 4, restored: 4, downloaded: 0 });
      for (const [file, bytes] of Object.entries(BYTES)) {
        expect(fs.readFileSync(path.join(root, file))).to.deep.equal(bytes);
      }
    });
  });

  it("rejects downloaded bytes that differ from the manifest digest", async function () {
    let error;
    const requests = [];
    try {
      await fetchZkAssets({
        root,
        baseUrl: "https://assets.example",
        fetchImpl: serve(requests, () => Buffer.from("tampered")),
        log: () => {},
      });
    } catch (caught) {
      error = caught;
    }
    expect(error?.message).to.contain("ZK asset SHA-256 mismatch");
    expect(requests).to.have.length(1);
    expect(
      fs.existsSync(path.join(root, "frontend/public/zk/identity/person_commitment.wasm")),
    ).to.equal(false);
  });

  it("names the publish step when the asset host lacks a pinned file", async function () {
    let error;
    let requests = 0;
    try {
      await fetchZkAssets({
        root,
        baseUrl: "https://assets.example",
        fetchImpl: async () => {
          requests += 1;
          return new Response("missing", { status: 404 });
        },
        log: () => {},
      });
    } catch (caught) {
      error = caught;
    }
    expect(error?.message).to.contain("HTTP 404");
    expect(error?.message).to.contain("npm run zk:assets:publish");
    expect(requests).to.equal(1);
  });

  it("accepts public pins without write credentials and never signs public requests", async function () {
    const requests = [];
    const result = await ensurePublishedZkAssets({
      root,
      env: {},
      baseUrl: "https://assets.example/",
      fetchImpl: async (url, init) => {
        requests.push([url, init.method, init.headers.authorization, init.redirect]);
        return new Response(null, { headers: { "content-encoding": "br" } });
      },
      log: () => {},
    });
    expect(result).to.deep.equal({ assetCount: 4, uploaded: 0 });
    expect(requests).to.deep.equal(
      listZkPublicAssets(root).map(({ key }) => [
        `https://assets.example/${key}`,
        "HEAD",
        undefined,
        "error",
      ]),
    );
  });

  it("never attempts publication in check-only mode even with write credentials", async function () {
    const methods = [];
    const fetchImpl = async (_url, init) => {
      methods.push(init.method);
      return new Response(null, { status: 404 });
    };
    for (const [baseUrl, error] of [
      ["", /VITE_ZK_ASSET_BASE_URL is required/],
      ["https://assets.example", /Missing public proving files/],
    ]) {
      await assert.rejects(
        ensurePublishedZkAssets({ root, baseUrl, checkOnly: true, env: CREDENTIALS, fetchImpl }),
        error,
      );
    }
    expect(methods).to.deep.equal(["HEAD", "HEAD", "HEAD", "HEAD"]);
  });

  it("publishes a missing pin once and checks that it becomes public", async function () {
    for (const file of Object.keys(BYTES)) writeLocal(file);
    const asset = listZkPublicAssets(root)[0];
    const baseUrl = "https://assets.example";
    const puts = [];
    let checks = 0;
    const result = await ensurePublishedZkAssets({
      root,
      env: CREDENTIALS,
      baseUrl,
      fetchImpl: async (url, init) => {
        if (init.method === "PUT") {
          puts.push([url, brotliDecompressSync(init.body)]);
          return new Response(null);
        }
        if (url === `${baseUrl}/${asset.key}`) checks++;
        const missing = url.endsWith(asset.key) && !puts.length;
        return new Response(null, {
          status: missing ? 404 : 200,
          headers: { "content-encoding": "br" },
        });
      },
      log: () => {},
    });
    expect(result).to.deep.equal({ assetCount: 4, uploaded: 1 });
    expect(puts).to.deep.equal([
      [`https://account.r2.cloudflarestorage.com/bucket/${asset.key}`, BYTES[asset.file]],
    ]);
    expect(checks).to.equal(2);
  });

  it("blocks an unreachable or incomplete public set without blindly writing", async function () {
    for (const file of Object.keys(BYTES)) writeLocal(file);
    for (const [status, message] of [
      [403, /HTTP 403/],
      [200, /Content-Encoding/],
      [404, /Published ZK asset is unavailable/],
    ]) {
      const writes = [];
      let failure;
      try {
        await ensurePublishedZkAssets({
          root,
          env: CREDENTIALS,
          baseUrl: "https://assets.example",
          fetchImpl: async (url, init) => {
            if (init.method !== "HEAD") writes.push(url);
            if (url.startsWith("https://assets.example/")) return new Response(null, { status });
            return new Response(null, { headers: { "content-encoding": "br" } });
          },
          log: () => {},
        });
      } catch (error) {
        failure = error;
      }
      expect(failure?.message).to.match(message);
      expect(writes).to.be.empty;
    }
  });

  it("uploads only objects the bucket lacks, signing each payload digest", async function () {
    for (const file of Object.keys(BYTES)) writeLocal(file);
    const existingKey = `${digest("identity/person_commitment.wasm")}/person_commitment.wasm.br`;
    const requests = [];
    const result = await publishZkAssets({
      root,
      env: CREDENTIALS,
      fetchImpl: async (url, init) => {
        requests.push({ url, method: init.method, headers: init.headers, body: init.body });
        if (init.method === "HEAD") {
          return new Response(null, {
            status: url.endsWith(existingKey) ? 200 : 404,
            headers: { "content-encoding": "br" },
          });
        }
        return new Response(null, { status: 200 });
      },
      log: () => {},
    });
    expect(result).to.deep.equal({ assetCount: 4, uploaded: 3 });
    const puts = requests.filter((request) => request.method === "PUT");
    expect(puts.map((request) => request.url)).to.deep.equal(
      listZkPublicAssets(root)
        .filter((asset) => asset.key !== existingKey)
        .map((asset) => `https://account.r2.cloudflarestorage.com/bucket/${asset.key}`),
    );
    for (const put of puts) {
      expect(put.headers["x-amz-content-sha256"]).to.equal(sha256(put.body));
      expect(put.headers["cache-control"]).to.equal("public, max-age=31536000, immutable");
      expect(put.headers["content-encoding"]).to.equal("br");
      const asset = listZkPublicAssets(root).find((item) => put.url.endsWith(`/${item.key}`));
      expect(brotliDecompressSync(put.body)).to.deep.equal(BYTES[asset.file]);
      expect(put.headers["x-amz-content-sha256"]).not.to.equal(asset.sha256);
      expect(put.headers.authorization).to.match(
        /^AWS4-HMAC-SHA256 Credential=key-id\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-encoding;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
      );
    }
    expect(puts.map((put) => put.headers["content-type"])).to.deep.equal([
      "application/octet-stream",
      "application/wasm",
      "application/octet-stream",
    ]);
  });

  it("compresses, reuses valid sidecars and repairs corrupt or stale copies", async function () {
    for (const file of Object.keys(BYTES)) writeLocal(file);
    const first = await compressZkAssets({ root, log: () => {} });
    expect(first.assetCount).to.equal(4);
    expect(first.compressed).to.equal(4);
    expect(first.rawBytes).to.equal(
      Object.values(BYTES).reduce((total, bytes) => total + bytes.length, 0),
    );
    for (const [file, original] of Object.entries(BYTES)) {
      expect(brotliDecompressSync(fs.readFileSync(path.join(root, `${file}.br`)))).to.deep.equal(
        original,
      );
      expect(fs.readFileSync(path.join(root, file))).to.deep.equal(original);
    }
    expect(await compressZkAssets({ root, log: () => {} })).to.deep.equal({
      ...first,
      compressed: 0,
    });

    const files = Object.keys(BYTES);
    fs.writeFileSync(path.join(root, `${files[0]}.br`), Buffer.from("corrupt"));
    fs.writeFileSync(path.join(root, `${files[1]}.br`), brotliCompressSync(Buffer.from("stale")));
    const repaired = await compressZkAssets({ root, log: () => {} });
    expect(repaired.compressed).to.equal(2);
    for (const file of files) {
      expect(brotliDecompressSync(fs.readFileSync(path.join(root, `${file}.br`)))).to.deep.equal(
        BYTES[file],
      );
    }
  });

  it("refuses an existing encoded URL without the required Content-Encoding metadata", async function () {
    for (const file of Object.keys(BYTES)) writeLocal(file);
    let error;
    const methods = [];
    try {
      await publishZkAssets({
        root,
        env: CREDENTIALS,
        fetchImpl: async (_url, init) => {
          methods.push(init.method);
          return new Response(null, { status: 200 });
        },
        log: () => {},
      });
    } catch (caught) {
      error = caught;
    }
    expect(error?.message).to.contain("missing Content-Encoding: br");
    expect(methods).to.deep.equal(["HEAD"]);
  });

  it("downloads Brotli over real HTTP and installs decoded files with their original digests", async function () {
    const requests = [];
    const assets = listZkPublicAssets(root);
    const server = createServer((request, response) => {
      requests.push(request.url);
      const asset = assets.find((item) => request.url === `/${item.key}`);
      if (!asset) {
        response.writeHead(404).end();
        return;
      }
      const bytes = brotliCompressSync(BYTES[asset.file]);
      response.writeHead(200, {
        "content-encoding": "br",
        "content-type": asset.file.endsWith(".wasm")
          ? "application/wasm"
          : "application/octet-stream",
        "content-length": bytes.length,
      });
      response.end(bytes);
    });
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const result = await fetchZkAssets({
        root,
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        log: () => {},
      });
      expect(result).to.deep.equal({ assetCount: 4, restored: 0, downloaded: 4 });
      expect(requests).to.deep.equal(assets.map((asset) => `/${asset.key}`));
      for (const [file, bytes] of Object.entries(BYTES)) {
        expect(fs.readFileSync(path.join(root, file))).to.deep.equal(bytes);
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("retries an HTTP download interrupted after its successful headers", async function () {
    this.timeout(5_000);
    const asset = listZkPublicAssets(root)[0];
    for (const file of Object.keys(BYTES)) if (file !== asset.file) writeLocal(file);
    let requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      const bytes = BYTES[asset.file];
      response.writeHead(200, { "content-length": bytes.length });
      if (requests === 1) {
        response.write(bytes.subarray(0, 2));
        setTimeout(() => response.destroy(), 20);
      } else {
        response.end(bytes);
      }
    });
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const result = await fetchZkAssets({
        root,
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        log: () => {},
      });
      expect(requests).to.equal(2);
      expect(result).to.deep.equal({ assetCount: 4, restored: 0, downloaded: 1 });
      expect(fs.readFileSync(path.join(root, asset.file))).to.deep.equal(BYTES[asset.file]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses to publish local files that differ from the manifest", async function () {
    for (const file of Object.keys(BYTES)) writeLocal(file);
    writeLocal(
      "frontend/public/zk/shielded/shielded_claim_64_final.zkey",
      Buffer.from("regenerated"),
    );
    let error;
    try {
      await publishZkAssets({
        root,
        env: CREDENTIALS,
        fetchImpl: async () => expect.fail("validate the complete set before contacting R2"),
        log: () => {},
      });
    } catch (caught) {
      error = caught;
    }
    expect(error?.message).to.contain("does not match its manifest digest");
    for (const file of Object.keys(BYTES)) {
      expect(fs.existsSync(path.join(root, `${file}.br`))).to.equal(false);
    }
  });

  it("retries reset connections and server errors but not client errors", async function () {
    const statuses = [];
    const flaky = (outcomes) => async () => {
      const outcome = outcomes.shift();
      if (outcome instanceof Error) throw outcome;
      statuses.push(outcome);
      return new Response(null, { status: outcome });
    };
    const options = { attempts: 3, delayMs: 0 };
    const reset = new TypeError("fetch failed");

    const recovered = await fetchWithRetry(flaky([reset, 503, 200]), "https://x/a", {}, options);
    expect(recovered.status).to.equal(200);
    expect(statuses).to.deep.equal([503, 200]);

    const missing = await fetchWithRetry(flaky([404, 200]), "https://x/b", {}, options);
    expect(missing.status).to.equal(404);

    const exhausted = await fetchWithRetry(flaky([500, 502, 503]), "https://x/c", {}, options);
    expect(exhausted.status).to.equal(503);

    let error;
    try {
      await fetchWithRetry(flaky([reset, reset, reset]), "https://x/d", { method: "PUT" }, options);
    } catch (caught) {
      error = caught;
    }
    expect(error?.message).to.equal("PUT https://x/d failed after 3 attempts");
    expect(error?.cause).to.equal(reset);
  });

  it("keeps body reads inside each attempt's timeout and retries with a fresh signal", async function () {
    const signals = [];
    const fetched = await fetchWithRetry(
      async (_url, { signal }) => {
        signals.push(signal);
        if (signals.length > 1) return new Response("complete");
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(Uint8Array.of(1));
              signal.addEventListener("abort", () => controller.error(signal.reason), {
                once: true,
              });
            },
          }),
        );
      },
      "https://assets.example/slow",
      {},
      {
        delayMs: 0,
        timeoutMs: 20,
        readResponse: (response) => response.text(),
      },
    );
    expect(fetched).to.equal("complete");
    expect(signals).to.have.length(2);
    expect(signals[0].aborted).to.equal(true);
    expect(signals[1]).not.to.equal(signals[0]);
    expect(signals[1].aborted).to.equal(false);
  });

  it("releases retried response bodies and leaves the final response readable", async function () {
    const cancelled = [];
    const statuses = [503, 429, 200];
    const response = await fetchWithRetry(
      async () => {
        const status = statuses.shift();
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("response"));
              controller.close();
            },
            cancel() {
              cancelled.push(status);
            },
          }),
          { status },
        );
      },
      "https://assets.example/retry",
      {},
      { delayMs: 0 },
    );
    expect(cancelled).to.deep.equal([503, 429]);
    expect(response.status).to.equal(200);
    expect(await response.text()).to.equal("response");
  });

  it("names every missing R2 credential", async function () {
    let error;
    try {
      await publishZkAssets({ root, env: { R2_BUCKET: "bucket" }, fetchImpl: async () => {} });
    } catch (caught) {
      error = caught;
    }
    expect(error?.message).to.equal(
      "Missing R2 credentials in .env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY",
    );
  });
});
