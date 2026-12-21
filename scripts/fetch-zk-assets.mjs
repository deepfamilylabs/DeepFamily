#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliDecompress } from "node:zlib";
import { loadEnv } from "vite";
import { fetchWithRetry, listZkPublicAssets } from "../lib/zkPublicAssets.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const decompress = promisify(brotliDecompress);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function localBytes(file) {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * The host production builds load proving files from, read the way the build reads it: the
 * environment first (Cloudflare Pages and CI set it there), then frontend/.env* files.
 */
export function configuredZkAssetBaseUrl(root = ROOT, { optional = false } = {}) {
  const { VITE_ZK_ASSET_BASE_URL: url } = loadEnv(
    "production",
    path.join(root, "frontend"),
    "VITE_ZK_ASSET_BASE_URL",
  );
  if (!url && !optional) {
    throw new Error(
      "VITE_ZK_ASSET_BASE_URL is not set; set it in frontend/.env.local, or in the environment in CI",
    );
  }
  return url || undefined;
}

/** The local Brotli copy decoded to its pinned bytes, or null when missing or stale. */
async function localCopy(file, digest) {
  const bytes = await localBytes(`${file}.br`);
  if (!bytes) return null;
  try {
    const decoded = await decompress(bytes);
    return sha256(decoded) === digest ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Save displaced files by digest so a branch switch cannot discard an unpublished key.
 * Only the manifest-selected bytes in frontend/public/zk can be published.
 */
async function preservePrevious(cache, bytes, digest) {
  await fs.mkdir(cache, { recursive: true });
  const file = path.join(cache, digest);
  try {
    await fs.writeFile(file, bytes, { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST" || !(await fs.readFile(file)).equals(bytes)) throw error;
  }
}

/** Install pinned browser files from a local copy or the public asset host. */
export async function fetchZkAssets({
  root = ROOT,
  baseUrl,
  fetchImpl = globalThis.fetch,
  log = console.log,
} = {}) {
  root = path.resolve(root);
  const assets = listZkPublicAssets(root);
  const cache = path.join(root, "zk-artifacts", "asset-cache");
  let restored = 0;
  let downloaded = 0;
  for (const asset of assets) {
    const destination = path.join(root, asset.file);
    const previous = await localBytes(destination);
    const digest = previous && sha256(previous);
    if (digest === asset.sha256) continue;
    let bytes = await localBytes(path.join(cache, asset.sha256));
    if (!bytes || sha256(bytes) !== asset.sha256)
      bytes = await localCopy(destination, asset.sha256);
    const fromCopy = bytes !== null;
    if (!fromCopy) {
      // Resolved on first use, so a checkout whose copies are all current needs no asset host.
      baseUrl = (baseUrl ?? configuredZkAssetBaseUrl(root)).replace(/\/+$/, "");
      const url = `${baseUrl}/${asset.key}`;
      const download = await fetchWithRetry(
        fetchImpl,
        url,
        { redirect: "error" },
        {
          readResponse: async (response) => ({
            response,
            bytes: response.ok ? Buffer.from(await response.arrayBuffer()) : null,
          }),
        },
      );
      const { response } = download;
      if (!response.ok) {
        throw new Error(
          `ZK asset download failed: HTTP ${response.status} ${url} (run npm run zk:assets:publish after setup)`,
        );
      }
      bytes = download.bytes;
      if (sha256(bytes) !== asset.sha256) throw new Error(`ZK asset SHA-256 mismatch: ${url}`);
    }
    if (previous) await preservePrevious(cache, previous, digest);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const temporary = `${destination}.install-${process.pid}`;
    try {
      await fs.writeFile(temporary, bytes, { flag: "wx" });
      await fs.rename(temporary, destination);
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
    if (fromCopy) restored += 1;
    else downloaded += 1;
    log(
      `[zk] ${fromCopy ? "Restored" : "Downloaded"} ${asset.file} (${(bytes.length / 1048576).toFixed(1)} MiB)`,
    );
  }
  log(
    `[zk] ${assets.length} browser proving files ready (${restored} restored locally, ${downloaded} downloaded)`,
  );
  return { assetCount: assets.length, restored, downloaded };
}

export async function fetchAfterGitUpdate({ root = ROOT, install = false } = {}) {
  // A checkout or merge can carry local edits across branches. Do not use an
  // uncommitted manifest as authority to replace ignored proving files.
  const dirty = execFileSync(
    "git",
    [
      "status",
      "--porcelain",
      "--",
      "circuits/zk-artifacts-manifest.json",
      "circuits/shielded-development-manifest.json",
      "circuits/shielded-production-manifest.json",
    ],
    { cwd: root, encoding: "utf8" },
  );
  if (dirty) {
    console.warn("[zk] Local manifest changes detected. Skipping automatic asset fetch.");
    return;
  }
  if (install && !configuredZkAssetBaseUrl(root, { optional: true })) return;
  await fetchZkAssets({ root });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--after-git") await fetchAfterGitUpdate();
  else await fetchZkAssets();
}
