import type { Plugin } from 'vite'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import {
  CSP_REPORT_PATH,
  buildContentSecurityPolicy,
  buildSecurityHeaders,
  cspOriginOf,
  renderPagesHeaders,
} from './src/shared/config/contentSecurityPolicy'
import { handleCspReportRequest } from '../lib/cspReport.js'
import { listServableBrotliAssets, listZkPublicAssets } from '../lib/zkPublicAssets.js'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const UNICODE_LICENSE_SHA256 = 'e7a93b009565cfce55919a381437ac4db883e9da2126fa28b91d12732bc53d96'

// Payers verify receive codes in the browser. The verification key is embedded in the bundle
// so that replacing a file under /zk cannot make a forged receive code verify.
const shieldedReceiveCredentialVerificationKeys = Object.fromEntries(
  ['receive', 'fund'].map(purpose => {
    const source = purpose === 'fund' ? 'shielded_fund_receive_credential' : 'shielded_receive_credential'
    const artifact = new URL(`./public/zk/shielded/${source}.vkey.json`, import.meta.url)
    return [purpose, fs.existsSync(artifact) ? JSON.parse(fs.readFileSync(artifact, 'utf8')) : null]
  })
)

const readReceiveLinkKeys = (required: boolean) => {
  const productionManifest = new URL('../circuits/shielded-production-manifest.json', import.meta.url)
  const manifestFile = fs.existsSync(productionManifest)
    ? productionManifest
    : new URL('../circuits/shielded-development-manifest.json', import.meta.url)
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
  const relativePath = 'frontend/public/zk/shielded/receive-link-keys.json'
  const artifact = new URL('../' + relativePath, import.meta.url)
  if (!manifest.linkKeys && !required) return null
  if (manifest.linkKeys?.path !== relativePath || !/^[0-9a-f]{64}$/.test(manifest.linkKeys?.sha256 ?? '')) {
    throw new Error('Receive linking keys are missing from the shielded manifest; rebuild the ZK artifacts')
  }
  const bytes = fs.readFileSync(artifact)
  if (createHash('sha256').update(bytes).digest('hex') !== manifest.linkKeys.sha256) {
    throw new Error('Receive linking keys differ from the shielded manifest')
  }
  const keys = JSON.parse(bytes.toString('utf8'))
  if (Object.keys(keys).sort().join() !== 'fund,receive') {
    throw new Error('Receive linking keys must authenticate both presentation circuits')
  }
  for (const kind of ['receive', 'fund']) {
    const key = keys[kind]
    const commonSignals = kind === 'fund' ? 9 : 8
    if (key?.verificationKey?.protocol !== 'groth16' ||
      key.verificationKey.nPublic !== commonSignals + 11 ||
      !Array.isArray(key.deltaG1) || key.deltaG1.length !== 3 ||
      !Array.isArray(key.issuerDeltaG1) || key.issuerDeltaG1.length !== 3) {
      throw new Error(`Invalid receive linking key for ${kind}`)
    }
    const issuerSource = kind === 'fund' ? 'shielded_fund_receive_credential' : 'shielded_receive_credential'
    const presentationSource = kind === 'fund' ? 'shielded_fund_receive_presentation' : 'shielded_receive_presentation'
    const issuerAction = kind === 'fund' ? 'fundReceiveCredential' : 'receiveCredential'
    const presentationAction = kind === 'fund' ? 'fundReceivePresentation' : 'receivePresentation'
    const issuerBytes = fs.readFileSync(new URL(`./public/zk/shielded/${issuerSource}.vkey.json`, import.meta.url))
    const issuerDigest = createHash('sha256').update(issuerBytes).digest('hex')
    const presentationBytes = fs.readFileSync(new URL(`./public/zk/shielded/${presentationSource}.vkey.json`, import.meta.url))
    if (issuerDigest !== key.issuerVerificationKeySha256 ||
      issuerDigest !== manifest.circuits?.[issuerAction]?.verificationKeySha256 ||
      createHash('sha256').update(presentationBytes).digest('hex') !== manifest.circuits?.[presentationAction]?.verificationKeySha256 ||
      JSON.stringify(JSON.parse(presentationBytes.toString('utf8'))) !== JSON.stringify(key.verificationKey)) {
      throw new Error(`Receive linking keys do not match the pinned ${kind} Circom verification keys`)
    }
  }
  return keys
}

// Raw proving WASM/zkey files are not in Git; the browser checks each load against these digests.
const zkAssetDigests = Object.fromEntries(
  listZkPublicAssets(fileURLToPath(new URL('..', import.meta.url))).map(asset => [asset.path, asset.sha256])
)

// Local Brotli copies that decode to their pinned digest and fit the Pages asset limit.
const servableZkCopies = (): string[] => {
  const { served, unusable } = listServableBrotliAssets(fileURLToPath(new URL('..', import.meta.url)))
  for (const file of unusable) console.warn(`[zk] ${file} is stale or over the Pages limit; the asset host serves it`)
  return served
}

const getManualChunk = (id: string): string | undefined => {
  const normalized = id.replace(/\\/g, '/')

  // Zod v4 decides whether to compile a parser with `new Function` as each object schema is
  // constructed, so the jitless switch must run before any chunk builds one at module scope.
  // In zod's own chunk it runs as soon as zod loads. Left in the entry chunk it ran only after
  // every chunk the entry imports, and the CSP blocked zod's eval probe on every page load.
  if (normalized.endsWith('/src/zodInit.ts')) return 'ui-vendor'

  // Keep the generated family ABIs cacheable across changes to the tree and person views.
  if (normalized.includes('/src/abi/DeepFamily')) return 'family-abi'

  if (
    normalized.includes('/src/domains/person/') ||
    normalized.includes('/src/domains/tree/')
  ) {
    return 'domain-person-tree'
  }

  if (!normalized.includes('/node_modules/')) return undefined

  if (
    normalized.includes('/node_modules/snarkjs/') ||
    normalized.includes('/node_modules/r1csfile/') ||
    normalized.includes('/node_modules/fastfile/') ||
    normalized.includes('/node_modules/ffjavascript/')
  ) {
    return 'zk-vendor'
  }
  if (
    normalized.includes('/node_modules/@noble/hashes/') ||
    normalized.includes('/node_modules/hash-wasm/') ||
    normalized.includes('/node_modules/poseidon-lite/')
  ) {
    return 'crypto-vendor'
  }
  if (
    normalized.includes('/node_modules/multiformats/') ||
    normalized.includes('/node_modules/@multiformats/')
  ) {
    return 'ipfs-vendor'
  }
  if (normalized.includes('/node_modules/ethers/')) return 'ethers'
  if (normalized.includes('/node_modules/d3/')) return 'd3'
  if (
    normalized.includes('/node_modules/react/') ||
    normalized.includes('/node_modules/react-dom/') ||
    normalized.includes('/node_modules/react-router-dom/') ||
    normalized.includes('/node_modules/scheduler/')
  ) {
    return 'react-vendor'
  }
  if (
    normalized.includes('/node_modules/lucide-react/') ||
    normalized.includes('/node_modules/react-hook-form/') ||
    normalized.includes('/node_modules/@hookform/resolvers/') ||
    normalized.includes('/node_modules/zod/')
  ) {
    return 'ui-vendor'
  }
  if (
    normalized.includes('/node_modules/i18next/') ||
    normalized.includes('/node_modules/react-i18next/') ||
    normalized.includes('/node_modules/i18next-browser-languagedetector/')
  ) {
    return 'i18n'
  }

  return undefined
}

// The same handler as the Pages Function (functions/__csp-report.ts), behind Node's req/res.
const cspReportPlugin = (opts: { reportFile?: string }): Plugin => {
  const record = (entry: object) => {
    console.warn('[csp-report]', entry)
    if (opts.reportFile) {
      fs.appendFileSync(opts.reportFile, `${JSON.stringify({ ts: Date.now(), ...entry })}\n`, 'utf8')
    }
  }
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const request = new Request(new URL(CSP_REPORT_PATH, 'http://localhost'), {
      method: req.method,
      headers: { 'content-type': req.headers['content-type'] ?? '' },
      body: req.method === 'POST' ? (Readable.toWeb(req) as ReadableStream) : undefined,
      duplex: 'half',
    } as RequestInit)
    // Connect ignores a returned promise, so a rejection here would end the whole dev server.
    handleCspReportRequest(request, record, { includeSample: true })
      .then(async (response) => {
        res.statusCode = response.status
        response.headers.forEach((value, name) => res.setHeader(name, value))
        res.end(await response.text())
      })
      .catch(() => {
        res.statusCode = 500
        res.end()
      })
  }

  return {
    name: 'deepfamily:csp-report-endpoint',
    configureServer(server) {
      server.middlewares.use(CSP_REPORT_PATH, handler)
    },
    configurePreviewServer(server) {
      server.middlewares.use(CSP_REPORT_PATH, handler)
    }
  }
}

// What Cloudflare Pages serves next to the bundle: `_headers`, holding the headers `vite preview`
// sends, and the Unicode notice for the normalization tables @deepfamily/protocol-core bundles.
// Emitted by the build itself so the headers come from exactly this build's env and mode.
const pagesOutputPlugin = (headers: Record<string, string>, brotliAssets: readonly string[]): Plugin => ({
  name: 'deepfamily:pages-output',
  apply: 'build',
  generateBundle() {
    // Declaring the encoding of each served proving copy lets fetch decode it to the pinned bytes.
    const encodings = Object.fromEntries(brotliAssets.map(asset => [`${asset}.br`, { 'Content-Encoding': 'br' }]))
    this.emitFile({ type: 'asset', fileName: '_headers', source: renderPagesHeaders(headers, encodings) })

    const license = fs.readFileSync(
      fileURLToPath(new URL('../packages/protocol-core/UNICODE-LICENSE.txt', import.meta.url))
    )
    if (createHash('sha256').update(license).digest('hex') !== UNICODE_LICENSE_SHA256) {
      this.error('Unicode license notice differs from the reviewed Unicode-3.0 bytes')
    }
    this.emitFile({ type: 'asset', fileName: 'third-party/UNICODE-LICENSE.txt', source: license })
  }
})

// Vite copies public/ before writing the bundle. Remote builds ship the small verification and
// linking keys plus the Brotli copies this site serves; raw proving files remain available for
// builds using same-origin /zk.
const zkOutputPlugin = (remoteAssets: boolean, brotliAssets: readonly string[]): Plugin => ({
  name: 'deepfamily:zk-output',
  apply: 'build',
  writeBundle(options) {
    const outDir = options.dir
    if (!outDir) return
    const served = new Set(brotliAssets.map(asset => `${asset}.br`))
    const prune = (directory: string) => {
      if (!fs.existsSync(directory)) return
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name)
        if (entry.isDirectory()) prune(file)
        else if (/\.(wasm|zkey)(\.br)?$/.test(entry.name)) {
          const urlPath = `/${path.relative(outDir, file).split(path.sep).join('/')}`
          if (entry.name.endsWith('.br') ? !served.has(urlPath) : remoteAssets) fs.rmSync(file)
        }
      }
    }
    prune(path.join(outDir, 'zk'))
  }
})

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const getEnv = (key: string): string | undefined => env[key] ?? process.env[key]

  // Builds load proving files from VITE_ZK_ASSET_BASE_URL, which Cloudflare Pages and CI set in
  // their settings and a local build reads from .env.local. There is no default host: a build
  // without it fails here rather than ship proofs that cannot load. An empty value serves the
  // files from this site's /zk. The dev server always serves the local copies.
  const zkAssetBaseUrlFromEnv = getEnv('VITE_ZK_ASSET_BASE_URL')
  if (command === 'build' && zkAssetBaseUrlFromEnv === undefined) {
    throw new Error('VITE_ZK_ASSET_BASE_URL is not set; see frontend/.env.example')
  }
  const zkAssetBuildBaseUrl = (zkAssetBaseUrlFromEnv ?? '').replace(/\/+$/, '')
  const zkAssetBaseUrl = command === 'build' ? zkAssetBuildBaseUrl : ''
  // A remote build serves each valid local Brotli copy from this site before the asset host;
  // same-origin builds and the dev server keep serving raw files.
  const zkSameOriginAssets = zkAssetBaseUrl ? servableZkCopies() : []
  const zkAssetOrigin = cspOriginOf('VITE_ZK_ASSET_BASE_URL', zkAssetBuildBaseUrl)

  const policyOptions = { env: getEnv, connectOrigins: zkAssetOrigin ? [zkAssetOrigin] : [] }
  const securityHeaders = buildSecurityHeaders(policyOptions)

  const reportFile = getEnv('DEEP_CSP_REPORT_FILE')
  const inquireShimPath = fileURLToPath(new URL('./src/shims/protobufjs-inquire.ts', import.meta.url))

  return {
    define: {
      __SHIELDED_RECEIVE_CREDENTIAL_VKEYS__: JSON.stringify(shieldedReceiveCredentialVerificationKeys),
      __RECEIVE_LINK_KEYS__: JSON.stringify(readReceiveLinkKeys(command === 'build')),
      __ZK_ASSET_BASE_URL__: JSON.stringify(zkAssetBaseUrl),
      __ZK_ASSET_DIGESTS__: JSON.stringify(zkAssetDigests),
      __ZK_SAME_ORIGIN_ASSETS__: JSON.stringify(zkSameOriginAssets),
    },
    plugins: [
      react(),
      cspReportPlugin({ reportFile }),
      pagesOutputPlugin(securityHeaders, zkSameOriginAssets),
      zkOutputPlugin(Boolean(zkAssetBaseUrl), zkSameOriginAssets),
    ],
    resolve: {
      alias: {
        '@protobufjs/inquire': inquireShimPath,
        '@protobufjs/inquire/index.js': inquireShimPath
      }
    },
    server: {
      // More stable local development configuration
      host: 'localhost',
      port: 5173,
      headers: {
        'Content-Security-Policy-Report-Only': buildContentSecurityPolicy({ ...policyOptions, dev: true })
      },
      // Better error handling
      hmr: {
        overlay: true
      }
    },
    preview: {
      headers: securityHeaders
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: getManualChunk
        }
      },
      // Increase chunk size warning limit to 1MB since some third-party libraries are indeed large
      chunkSizeWarningLimit: 1000
    },
    // Workers are single IIFE bundles. The ZK worker derives receive-code viewing
    // keys with @hpke, whose Node <= 18 fallback is a dynamic import("crypto");
    // workers always have globalThis.crypto, so inline it instead of splitting.
    worker: {
      rollupOptions: {
        output: {
          inlineDynamicImports: true
        }
      }
    },
    // Optimize dependency pre-bundling. The dep scanner does not follow Worker
    // entries, so snarkjs (zk.worker) is listed to avoid a mid-proof full reload
    // when Vite discovers it at runtime.
    optimizeDeps: {
      include: ['ethers', 'react', 'react-dom', 'react-router-dom', 'snarkjs']
    }
  }
})
