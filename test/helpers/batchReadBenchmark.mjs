// Opt-in comparison with production artifacts from the reference commit.
// The fixture, state snapshot and RPC are all local to Hardhat's test network.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { join } from "node:path";
import { once } from "node:events";
import { tsImport } from "tsx/esm/api";
import { normalizePortableCommand } from "../../scripts/lib/portableCommand.mjs";
import {
  makeStubProof,
  makeAddPersonPublicSignals,
  computePersonHash,
  computeProfileIdentityCommitment,
} from "./testHelper.mjs";

const implementationSlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const samples = 20;
const referenceCommit = "ccdaefb1ab1ccfb089115a2f5a6dd88708da3af2";

function referenceArtifacts(directory) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const work = directory ? undefined : mkdtempSync(join(tmpdir(), "deepfamily-reference-"));
  try {
    if (work) {
      const archive = join(work, "reference.tar");
      execFileSync("git", ["archive", "--output", archive, referenceCommit], { cwd: root });
      execFileSync("tar", ["-xf", archive, "-C", work]);
      symlinkSync(join(root, "node_modules"), join(work, "node_modules"), "junction");
      const { executable, args } = normalizePortableCommand({
        executable: "npm",
        args: ["run", "build"],
      });
      execFileSync(executable, args, { cwd: work, stdio: "inherit" });
    }
    const artifacts = {};
    for (const [name, size] of Object.entries({
      DeepFamily: 24345,
      DeepFamilyReader: 9576,
      NFTProfileLib: 13595,
    })) {
      const folder = directory || join(work, "artifacts", "contracts", "family", name + ".sol");
      const artifact = JSON.parse(readFileSync(join(folder, name + ".json")));
      assert.equal((artifact.deployedBytecode.length - 2) / 2, size, name + " reference size");
      artifacts[name] = artifact;
    }
    return artifacts;
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
  }
}

async function transport(provider) {
  let counts;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    const reply = { jsonrpc: "2.0", id };
    try {
      reply.result = await provider.send(method, params);
    } catch (e) {
      reply.error = { code: Number(e.code) || -32603, message: e.message };
    }
    const response = JSON.stringify(reply);
    counts.request += Buffer.byteLength(body);
    counts.response += Buffer.byteLength(response);
    counts.http++;
    if (method === "eth_call") {
      counts.calls++;
      if (reply.result) counts.abi += (reply.result.length - 2) / 2;
    } else counts.other++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const network = await provider.getNetwork();
  const rpc = {
    getNetwork: () => network,
    send: async (method, params) => {
      const result = await (
        await fetch(url, {
          method: "POST",
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        })
      ).json();
      if (result.error) throw Object.assign(new Error(result.error.message), result.error);
      return result.result;
    },
  };
  async function measure(name, run, expectedCalls) {
    const elapsed = [];
    let value;
    for (let i = 0; i < samples; ++i) {
      counts = { calls: 0, abi: 0, other: 0, http: 0, request: 0, response: 0 };
      const start = performance.now();
      value = await run();
      elapsed.push(performance.now() - start);
      assert.equal(counts.calls, expectedCalls);
    }
    elapsed.sort((a, b) => a - b);
    const percentile = (q) => elapsed[Math.ceil(q * samples) - 1].toFixed(2);
    console.log(
      name,
      JSON.stringify({ samples, ...counts, p50: percentile(0.5), p95: percentile(0.95) }),
    );
    return value;
  }
  return { rpc, measure, close: () => server.close() };
}

export async function measureBatchReads(fixture, directory) {
  const artifacts = referenceArtifacts(directory);
  const { family, reader, hash, alice, bob, args, ethers, addVersion, person } = fixture;
  const { provider, ContractFactory, Contract } = ethers;
  const deploy = async (name, params = [], library) => {
    const { abi, bytecode } = artifacts[name];
    const linked = library
      ? bytecode.replaceAll(/__\$[a-f0-9]{34}\$__/g, library.target.slice(2))
      : bytecode;
    const instance = await new ContractFactory(abi, linked, alice).deploy(...params);
    return instance.waitForDeployment();
  };
  const original = await deploy("DeepFamily", [], await deploy("NFTProfileLib"));
  const previous = new Contract(family.target, original.interface, alice);
  const oldReader = await deploy("DeepFamilyReader", [family.target]);
  const oldSlot = ethers.zeroPadValue(original.target, 32);
  async function reference(run) {
    const id = await provider.send("evm_snapshot", []);
    try {
      await provider.send("hardhat_setStorageAt", [family.target, implementationSlot, oldSlot]);
      return await run();
    } finally {
      assert.equal(await provider.send("evm_revert", [id]), true);
    }
  }
  async function writes() {
    const gas = {};
    const events = [];
    const start = (await provider.getBlock("latest")).timestamp;
    for (const [action, submit] of [
      ["add", () => addVersion(999)],
      ["mint", () => family.mintPersonVersionNFT(...args)],
      ["transfer", () => family.transferFrom(alice.address, bob.address, 1)],
      ["endorse", () => family.connect(bob).endorseVersion(hash, 1, 1, 0)],
      ["cancel", () => family.connect(bob).cancelEndorsement(hash, 1, 1)],
      ["pin", () => family.setPinnedTokenId(hash, 1, 1)],
    ]) {
      await provider.send("evm_setNextBlockTimestamp", [start + 60 * (events.length + 1)]);
      const receipt = await (await submit()).wait();
      gas[action] = Number(receipt.gasUsed);
      events.push(receipt.logs.map(({ address, topics, data }) => ({ address, topics, data })));
    }
    const state = await Promise.all([
      family.personVersionAt(hash, 1),
      family.ownerOf(1),
      family.tokenRecord(1),
      family.endorsementOf(hash, bob.address),
      family.pinnedTokenIdOf(hash, 1, alice.address),
    ]);
    return { gas, events, state: state.map((row) => (Array.isArray(row) ? Array.from(row) : row)) };
  }
  const before = await reference(writes);
  const id = await provider.send("evm_snapshot", []);
  const after = await writes();
  assert.deepEqual(after.state, before.state);
  assert.deepEqual(after.events, before.events);
  for (const [operation, gas] of Object.entries(after.gas)) {
    assert.ok(
      gas <= before.gas[operation],
      `${operation} gas regression (${before.gas[operation]} -> ${gas})`,
    );
  }
  console.log("writes", JSON.stringify([before.gas, after.gas]));
  assert.equal(await provider.send("evm_revert", [id]), true);
  for (let i = 0; i < 100; i++) await family.mintPersonVersionNFT(...args);
  for (let i = 1; i < 100; i++) await addVersion(1000 + i);
  await family.setPinnedTokenId(hash, 1, 7);
  const from = alice.address;
  const data = (contract, method, params) => {
    // The reference derives the pin from msg.sender. Request the same viewer explicitly.
    const needsViewer =
      contract === reader &&
      (method === "getVersionDetails" || method === "listVersionEndorsements");
    return {
      from,
      to: contract.target,
      data: contract.interface.encodeFunctionData(method, needsViewer ? [...params, from] : params),
    };
  };
  // Transpose each migrated row page into the exact reference wire order.
  const columns = {
    listVersionEndorsements: [
      "versionIndex",
      "endorsementCount",
      "latestTokenId",
      "tokenCount",
      "pinnedTokenId",
    ],
    listUserEndorsements: [
      "personHash",
      "versionIndex",
      "endorsementCount",
      "latestTokenId",
      "endorsedTokenId",
    ],
    listChildren: ["childHash", "childVersionIndex"],
    listVersionTokens: ["tokenId", "owner", "cumulativeEndorsementCount"],
  };
  const referenceEncoding = (source, method, result) => {
    if (source !== reader || !columns[method]) return result;
    const page = reader.interface.decodeFunctionResult(method, result);
    const fields = columns[method].map((name) => page.items.map((row) => row[name]));
    const cursor = page.slice(1);
    if (method === "listVersionEndorsements") fields.splice(3, 0, ...cursor);
    else fields.push(...cursor);
    return oldReader.interface.encodeFunctionResult(method, fields);
  };
  const calls = [
    ["listVersionEndorsements", [hash, 0, 100]],
    ["listUserEndorsements", [from, 0, 200]],
    ["listPersonVersions", [hash, 0, 200]],
    ["listVersionTokens", [hash, 1, 0, 100]],
    ["getVersionDetails", [hash, 1]],
    ["getNFTDetails", [7]],
    ["listVersionTokens", [hash, 1, 99, 2]],
    ["listPersonVersions", [hash, 100, 0]],
  ];
  const compare = async (source) =>
    Promise.all(
      calls.map(async ([method, params]) =>
        referenceEncoding(source, method, await provider.call(data(source, method, params))),
      ),
    );
  const revertData = async (source, method, params) => {
    try {
      await provider.call(data(source, method, params));
    } catch (error) {
      assert.match(error.data, /^0x[0-9a-f]{8}/i);
      return error.data;
    }
    assert.fail("Expected revert in " + method);
  };
  for (const [method, params] of [
    ["listVersionEndorsements", [hash, 0, 201]],
    ["listVersionTokens", [hash, 0, 0, 1]],
    ["getVersionDetails", [ethers.ZeroHash, 1]],
    ["getNFTDetails", [101]],
    ["listTrustedEndorsers", [hash, 101, 0, 1]],
  ]) {
    const before = await reference(() => revertData(oldReader, method, params));
    assert.equal(await revertData(reader, method, params), before);
  }
  for (const [method, params] of [
    ["setPinnedTokenId", [hash, 1, 101]],
    ["cancelEndorsement", [hash, 1, 7]],
    ["transferFrom", [bob.address, alice.address, 1]],
  ]) {
    const before = await reference(() => revertData(previous, method, params));
    assert.equal(await revertData(family, method, params), before);
  }

  const { createAccountReadGateway } = await tsImport(
    "../../frontend/src/shared/clients/accountReadGateway.ts",
    import.meta.url,
  );
  const { QueryCache } = await tsImport(
    "../../frontend/src/shared/cache/QueryCache.ts",
    import.meta.url,
  );
  const { rpc, measure, close } = await transport(provider);
  try {
    const old = await reference(async () => {
      const call = async (method, ...params) => {
        const input = data(previous, method, params);
        const response = await rpc.send("eth_call", [input, "latest"]);
        const out = previous.interface.decodeFunctionResult(method, response);
        return out.length === 1 ? out[0] : out;
      };
      const list = async () => {
        const balance = Number(await call("balanceOf", from));
        // Match the original gateway's two Promise.all waves, including its
        // concurrent record/profile requests. Only the HTTP transport is shared.
        const ids = await Promise.all(
          Array.from({ length: Math.min(balance, 100) }, (_, i) =>
            call("tokenOfOwnerByIndex", from, i),
          ),
        );
        return Promise.all(
          ids.map(async (id) => {
            const [record, profile] = await Promise.all([
              call("tokenRecord", id),
              call("getNFTProfile", id),
            ]);
            return {
              tokenId: Number(id),
              personHash: record.personHash,
              versionIndex: Number(record.versionIndex),
              nickname: profile.nickname,
              fullName: profile.identity.fullName,
              hasAvatar: profile.avatar.payloadLength > 0n,
            };
          }),
        );
      };
      const rows = await measure("reference", list, 301);
      let gas = await provider.estimateGas(data(previous, "balanceOf", [from]));
      for (const [i, row] of rows.entries()) {
        for (const [method, params] of [
          ["tokenOfOwnerByIndex", [from, i]],
          ["tokenRecord", [row.tokenId]],
          ["getNFTProfile", [row.tokenId]],
        ])
          gas += await provider.estimateGas(data(previous, method, params));
      }
      const stats = await provider.call(data(previous, "versionStatsPage", [hash, from, 0, 100]));
      console.log("reference estimates", String(gas), ethers.dataLength(stats));
      return { rows, outputs: await compare(oldReader) };
    });
    assert.deepEqual(await compare(reader), old.outputs);
    const makeList = (runner) => {
      const gateway = createAccountReadGateway(
        family,
        { target: reader.target, interface: reader.interface, runner },
        new QueryCache(),
        from,
      );
      return async () => (await gateway.listNftsByOwner(from, 0, 100)).rows;
    };
    for (const offset of [0, 50]) {
      const input = data(reader, "listOwnedNFTs", [from, offset, 50]);
      const gas = Number(await provider.estimateGas(input));
      const bytes = ethers.dataLength(await provider.call(input));
      console.log("page estimate", offset, gas, bytes);
      assert.equal(bytes, 33_760);
      assert.ok(gas <= 2_577_978, `Wallet page gas regression at offset ${offset}: ${gas}`);
    }
    // Send the canonical selector to the local node. Only the degraded case injects a rejection.
    const cold = await measure("cold", () => makeList(rpc)(), 2);
    assert.deepEqual(cold, old.rows);
    const hot = makeList(rpc);
    await hot();
    assert.deepEqual(await measure("hot", hot, 0), cold);
    const fallback = () =>
      makeList({
        ...rpc,
        send: async (method, params) => {
          if (method === "eth_call" && params[1]?.blockHash)
            return rpc.send(method, [params[0], { blockHash: "0x" }]).catch(() => {
              throw new Error("invalid block parameter");
            });
          return rpc.send(method, params);
        },
      })();
    assert.deepEqual(await measure("number fallback", fallback, 3), cold);
  } finally {
    close();
  }

  // The owner sample stays at 100. A second wallet endorses and mints once for
  // each of 100 children. The contributor is already a trusted endorser.
  const fatherIdentityCommitment = computeProfileIdentityCommitment(ethers, person);
  for (let i = 0; i < 100; ++i) {
    if (i) await family.addTrustedEndorser(hash, 1, ethers.toBeHex(2000 + i, 20));
    const identityCommitment = BigInt(10000 + i);
    const personHash = computePersonHash(ethers, identityCommitment);
    const member = family.connect(bob);
    await member.addPersonVersion(
      makeStubProof(),
      makeAddPersonPublicSignals(identityCommitment, bob.address, { fatherIdentityCommitment }),
      0,
      0,
    );
    await member.endorseVersion(personHash, 1, 0, 0);
    const mint = args.slice();
    mint[1] = { ...args[1], identityCommitment };
    await member.mintPersonVersionNFT(...mint);
  }

  async function pageMetrics(source, method, params) {
    const tx = data(source, method, params);
    const result = await provider.call(tx);
    assert.equal(source.interface.decodeFunctionResult(method, result)[0].length, 100);
    const { structLogs, failed } = await provider.send("debug_traceCall", [
      tx,
      "latest",
      { disableStorage: true, disableMemory: true, disableStack: true },
    ]);
    assert.equal(failed, false);
    const count = (opcode, depth) =>
      structLogs.filter((step) => step.op === opcode && (!depth || step.depth === depth)).length;
    assert.equal(count("SSTORE") + count("TSTORE"), 0);
    const metrics = {
      calls: count("STATICCALL", 1),
      loads: count("SLOAD"),
      gas: Number(await provider.estimateGas(tx)),
      bytes: ethers.dataLength(result),
    };
    console.log(method, source === reader ? "current" : "reference", JSON.stringify(metrics));
    return { result, metrics };
  }
  for (const [method, params] of [
    ["listVersionEndorsements", [hash, 0, 100]],
    ["listUserEndorsements", [bob.address, 0, 100]],
    ["listChildren", [hash, 0, 0, 100]],
    ["listVersionTokens", [hash, 1, 0, 100]],
    ["listTrustedEndorsers", [hash, 1, 0, 100]],
    ["listPersonVersions", [hash, 0, 100]],
  ]) {
    const prior = await reference(() => pageMetrics(oldReader, method, params));
    const current = await pageMetrics(reader, method, params);
    assert.equal(referenceEncoding(reader, method, current.result), prior.result);
    const savedBytes = columns[method] ? 64 * (columns[method].length - 1) : 0;
    assert.equal(current.metrics.bytes, prior.metrics.bytes - savedBytes);
    // Both the unspecified parent bucket and a nonempty mint history avoid
    // the reference's version-count lookup (one proxy call, two SLOADs).
    const skippedCount = ["listChildren", "listVersionTokens"].includes(method) ? 1 : 0;
    assert.equal(current.metrics.calls, prior.metrics.calls - skippedCount);
    assert.equal(current.metrics.loads, prior.metrics.loads - 2 * skippedCount);
    assert.ok(
      current.metrics.gas <= prior.metrics.gas,
      `${method} gas regression (${prior.metrics.gas} -> ${current.metrics.gas})`,
    );
  }
  await pageMetrics(reader, "listVersionOptions", [hash, 0, 100]);
}
