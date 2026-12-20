import "../hardhat-test-setup.mjs";
import hre from "hardhat";
import { expect } from "chai";
import { readFileSync } from "node:fs";
import {
  encodeStoryRecord,
  STORY_BIOGRAPHY_SCHEMA_ID,
  STORY_ENVELOPE_SCHEMA_ID,
} from "@deepfamily/protocol-core";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import {
  addPerson,
  computeProfileIdentityCommitment,
  makeAddPersonPublicSignals,
  makeStubProof,
  makeTestPerson,
  setupStubVerifiers,
  stubMintArgs,
} from "./helpers/testHelper.mjs";

const max64 = (1n << 64n) - 1n;
const maxName = "林".repeat(85) + "A";
const maxNick = "🌱".repeat(32);
const avatar = readFileSync(new URL("./fixtures/avatar-256.jpg", import.meta.url));

async function createFamily() {
  const { ethers } = hre;
  const { deepFamily: family, deepFamilyReader: reader } =
    await hre.networkHelpers.loadFixture(deployIntegratedFixture);
  const [alice, bob] = await ethers.getSigners();
  await setupStubVerifiers(ethers, family);
  const person = makeTestPerson("Batch");
  const hash = await addPerson(ethers, family, alice, null, { person });
  await family.endorseVersion(hash, 1, 0, 0);
  const commitment = computeProfileIdentityCommitment(ethers, person);
  const addVersion = (fatherIdentityCommitment) =>
    family.addPersonVersion(
      makeStubProof(),
      makeAddPersonPublicSignals(commitment, alice.address, { fatherIdentityCommitment }),
      0,
      0,
    );
  const args = await stubMintArgs(ethers, person);
  args[4] = { ...args[4], nickname: maxNick, identity: { ...args[4].identity, fullName: maxName } };
  return { ethers, family, reader, alice, bob, person, hash, addVersion, args };
}

describe("Bounded family batch reads", function () {
  this.timeout(120000);

  it("round-trips checked adjacent lanes and random words", async () => {
    const codec = await hre.ethers.deployContract("FamilyReadCodecHarness");
    const samples = [0n, max64, (1n << 53n) + 1n, 1n << 63n];
    for (let i = 0; i < 32; ++i) samples.push(BigInt(hre.ethers.id("batch" + i)) & max64);
    for (const n of samples) {
      const fields = [n, max64 - n, n, max64];
      const [word, decoded] = await codec.fields(...fields);
      expect(Array.from(decoded)).to.deep.equal(fields);
      expect(word).to.equal(fields.reduceRight((a, b) => (a << 64n) | b, 0n));
    }
    expect((await codec.fields(0, 0, 0, 0))[0]).to.equal(0n);
    expect((await codec.fields(max64, max64, max64, max64))[0]).to.equal(hre.ethers.MaxUint256);
    for (let i = 0; i < 4; ++i) {
      const fields = [0n, 0n, 0n, 0n];
      fields[i] = max64 + 1n;
      await expect(codec.fields(...fields)).to.be.revertedWithCustomError(
        codec,
        "SafeCastOverflowedUintDowncast",
      );
    }
  });

  it("matches independent getters through repeated endorsements, missing versions and viewer pins", async () => {
    const { ethers, alice, bob, family, reader, hash, addVersion, args } = await createFamily();
    await addVersion(101);
    for (let i = 0; i < 2; ++i) await family.mintPersonVersionNFT(...args);
    await family.setPinnedTokenId(hash, 1, 1);
    await family.connect(bob).endorseVersion(hash, 1, 2, 0);
    await family.connect(bob).endorseVersion(hash, 2, 0, 0);
    await family.connect(bob).cancelEndorsement(hash, 2, 0);
    await family.connect(bob).endorseVersion(hash, 1, 2, 0);
    const refs = [
      [hash, 1],
      [hash, 0],
      [hash, 2],
      [ethers.ZeroHash, 1],
      [hash, 1],
      [hash, ethers.MaxUint256],
    ];
    for (const viewer of [alice.address, bob.address, ethers.ZeroAddress]) {
      const summaries = await reader.getVersionSummaries(refs, viewer);
      const full = await reader.getVersionDetailsBatch(refs, viewer);
      expect(full.summaries).to.deep.equal(summaries);
      for (const [i, [h, v]] of refs.entries()) {
        if (h !== hash || ![1, 2].includes(v)) {
          expect(summaries[i]).to.deep.equal([false, 0n, 0n, 0n, 0n]);
          expect(full.records[i].personHash).to.equal(ethers.ZeroHash);
          continue;
        }
        const record = await family.personVersionAt(h, v - 1);
        const [latest, count] = await family.versionTokenSummary(h, v);
        const pin = await family.pinnedTokenIdOf(h, v, viewer);
        expect(summaries[i]).to.deep.equal([true, record.endorsementCount, latest, count, pin]);
        expect(full.records[i]).to.deep.equal(record);
      }
    }
    expect((await reader.listVersionEndorsements(hash, 0, 2)).pinnedTokenIds).to.deep.equal([
      1n,
      0n,
    ]);
    expect(
      (await reader.connect(bob).listVersionEndorsements(hash, 0, 2)).pinnedTokenIds,
    ).to.deep.equal([0n, 0n]);
    for (const user of [alice, bob]) {
      const page = await reader.listUserEndorsements(user.address, 0, 200);
      const [version, target] = await family.endorsementOf(hash, user.address);
      expect(page.personHashes).to.deep.equal([hash]);
      expect(page.versionIndices[0]).to.equal(version);
      expect(page.endorsedTokenIds[0]).to.equal(target);
      expect(page.latestTokenIds[0]).to.equal(2n);
    }
    expect(
      (await reader.listVersionTokens(hash, 1, 0, 200)).cumulativeEndorsementCounts,
    ).to.deep.equal([0n, 2n]);
    await family.setPinnedTokenId(hash, 1, 0);
    expect((await reader.getVersionSummaries(refs, alice.address))[0].pinnedTokenId).to.equal(0n);
    await expect(reader.getVersionDetails(hash, 3)).to.be.revertedWithCustomError(
      reader,
      "InvalidVersionIndex",
    );
  });

  it("preserves ERC721 enumeration, masked fields, avatar presence and empty-page behavior", async () => {
    const { ethers, family, reader, alice, bob, hash, person, args } = await createFamily();
    expect((await reader.listOwnedNFTs(bob.address, 0, 50)).items).to.have.length(0);
    await family.mintPersonVersionNFT(...args);
    for (const options of [{ nickname: "中文", avatar }, { nickname: "" }]) {
      await family.mintPersonVersionNFT(
        ...(await stubMintArgs(ethers, person, { disclosureMask: 0, ...options })),
      );
    }
    expect((await reader.listOwnedNFTs(alice.address, 0, 50)).items).to.deep.equal([
      [1n, hash, 1n, maxName, maxNick, false],
      [2n, hash, 1n, "", "中文", true],
      [3n, hash, 1n, "", "", false],
    ]);
    const batch = await reader.getNFTProfiles([3, 1, 2, 1]);
    for (const [i, id] of [3, 1, 2, 1].entries())
      expect(batch[i]).to.deep.equal(await reader.getNFTProfile(id));
    await family.transferFrom(alice.address, bob.address, 1);
    for (const user of [alice, bob]) {
      const { items, totalCount } = await reader.listOwnedNFTs(user.address, 0, 50);
      expect(totalCount).to.equal(await family.balanceOf(user.address));
      for (const [index, item] of items.entries()) {
        const id = await family.tokenOfOwnerByIndex(user.address, index);
        const record = await family.tokenRecord(id);
        expect(item.tokenId).to.equal(id);
        expect(item.personHash).to.equal(record.personHash);
        expect(item.versionIndex).to.equal(record.versionIndex);
        expect(await family.ownerOf(item.tokenId)).to.equal(user.address);
      }
    }
    expect((await reader.listOwnedNFTs(alice.address, 1, 50)).nextOffset).to.equal(2n);
    for (const offset of [2, ethers.MaxUint256]) {
      expect(await reader.listOwnedNFTs(alice.address, offset, 50)).to.deep.equal([
        [],
        2n,
        false,
        2n,
      ]);
    }
    expect(await reader.listOwnedNFTs(alice.address, 1, 0)).to.deep.equal([[], 2n, false, 1n]);
    await expect(family.packedStatsPage(hash, alice.address, 1, 1)).to.be.revertedWithPanic(0x32);
    await expect(family.versionTokensPage(hash, 1, 3, 1)).to.be.revertedWithPanic(0x32);
    await expect(reader.getNFTProfiles([0])).to.be.revertedWithCustomError(
      reader,
      "ERC721NonexistentToken",
    );
  });

  it("pages across a mined transfer, then refreshes both owner enumerations at the new head", async () => {
    const { family, reader, alice, bob, args } = await createFamily();
    const { tsImport } = await import("tsx/esm/api");
    const { createAccountReadGateway } = await tsImport(
      "../frontend/src/shared/clients/accountReadGateway.ts",
      import.meta.url,
    );
    const { QueryCache } = await tsImport(
      "../frontend/src/shared/cache/QueryCache.ts",
      import.meta.url,
    );
    for (let i = 0; i < 3; ++i) await family.mintPersonVersionNFT(...args);
    const gateway = createAccountReadGateway(family, reader, new QueryCache(), alice.address);
    const cursor = {};
    const before = await gateway.listNftsByOwner(alice.address, 0, 1, cursor);
    const pinned = cursor.block.hash;
    expect(before.rows[0].tokenId).to.equal(1);
    await (await family.transferFrom(alice.address, bob.address, 1)).wait();
    const next = await gateway.listNftsByOwner(alice.address, before.nextOffset, 2, cursor);
    expect(next.rows.map((row) => row.tokenId)).to.deep.equal([2, 3]);
    expect(next.totalCount).to.equal(3);
    expect((await gateway.listNftsByOwner(alice.address, 0, 1, cursor)).rows).to.deep.equal(
      before.rows,
    );
    expect(cursor.block.hash).to.equal(pinned);
    for (const owner of [alice.address, bob.address]) {
      const fresh = {};
      const page = await gateway.listNftsByOwner(owner, 0, 50, fresh);
      expect(fresh.block.hash).not.to.equal(pinned);
      expect(page.totalCount).to.equal(Number(await family.balanceOf(owner)));
      for (const [index, row] of page.rows.entries()) {
        expect(BigInt(row.tokenId)).to.equal(await family.tokenOfOwnerByIndex(owner, index));
        expect(await family.ownerOf(row.tokenId)).to.equal(owner);
      }
    }
  });

  it("reads Archive counts and record zero for empty, ordinary and biography-first NFTs", async () => {
    const { ethers, family, reader, person, args } = await createFamily();
    const archive = await ethers.getContractAt("DeepFamilyArchive", await reader.ARCHIVE());
    const story = (recordType) =>
      encodeStoryRecord({ title: "", content: "Memoir", recordType, attachmentURI: "" });
    await family.mintPersonVersionNFT(...args);
    await family.mintPersonVersionNFT(...args);
    await family.mintPersonVersionNFT(
      ...(await stubMintArgs(ethers, person, { storyPayload: story(0) })),
    );
    const payload = story(1);
    for (const id of [2, 3]) {
      const state = await archive.storyState(id);
      await archive.appendStoryRecord(
        id,
        state.totalRecords,
        state.recordsHead,
        STORY_ENVELOPE_SCHEMA_ID,
        payload,
        ethers.keccak256(payload),
      );
    }
    const rows = await reader.getStorySummaries([3, 1, 2, 3]);
    expect(rows.map((row) => row.state.totalRecords)).to.deep.equal([2n, 0n, 1n, 2n]);
    expect(rows[0].initial.schemaId).to.equal(STORY_BIOGRAPHY_SCHEMA_ID);
    expect(rows[0].initial).to.deep.equal(await reader.getStoryRecordRef(3, 0));
    expect(rows[1].initial.blob.pointer).to.equal(ethers.ZeroAddress);
    expect(rows[2].initial.schemaId).to.equal(STORY_ENVELOPE_SCHEMA_ID);
    expect(rows[2].state).to.deep.equal(await reader.getStoryState(2));
    expect(rows[3]).to.deep.equal(rows[0]);
    expect(await reader.getStorySummaries([])).to.have.length(0);
    expect(await reader.getStorySummaries(Array(100).fill(2))).to.have.length(100);
    await expect(reader.getStorySummaries(Array(101).fill(0))).to.be.revertedWithCustomError(
      reader,
      "PageSizeExceedsLimit",
    );
    await expect(reader.getStorySummaries([4])).to.be.revertedWithCustomError(
      family,
      "ERC721NonexistentToken",
    );
  });

  it("enforces the batch limits before reading or allocating", async () => {
    const { family, reader, alice, hash, args } = await createFamily();
    await family.mintPersonVersionNFT(...args);
    for (const n of [0, 1, 49, 50, 51, 99, 100, 101, 199, 200, 201]) {
      const refs = Array(n).fill([hash, 1]);
      if (n <= 200) {
        expect(await reader.getVersionSummaries(refs, alice.address)).to.have.length(n);
        expect((await reader.listVersionOptions(hash, 0, n)).items).to.have.length(Math.min(n, 1));
      } else {
        await expect(reader.getVersionSummaries(refs, alice.address)).to.be.revertedWithCustomError(
          reader,
          "PageSizeExceedsLimit",
        );
        await expect(family.versionBatch(refs, alice.address, false)).to.be.revertedWithCustomError(
          family,
          "InvalidBatchSize",
        );
      }
      if (n <= 50) {
        expect(await reader.getNFTProfiles(Array(n).fill(1))).to.have.length(n);
      } else {
        await expect(reader.listOwnedNFTs(alice.address, 0, n)).to.be.revertedWithCustomError(
          reader,
          "PageSizeExceedsLimit",
        );
        await expect(reader.getNFTProfiles(Array(n).fill(0))).to.be.revertedWithCustomError(
          reader,
          "PageSizeExceedsLimit",
        );
        await expect(family.ownedTokensPage(alice.address, 0, n)).to.be.revertedWithCustomError(
          family,
          "InvalidBatchSize",
        );
      }
    }
  });

  it("keeps read-only calls to the bound family constant from one row to a full page", async () => {
    const { ethers, family, reader, alice, hash, addVersion, person } = await createFamily();
    const args = await stubMintArgs(ethers, person, { disclosureMask: 0 });
    for (let i = 0; i < 50; i++) await family.mintPersonVersionNFT(...args);
    for (let i = 1; i < 100; i++) await addVersion(1000 + i);
    const data = family.interface.encodeFunctionData("packedStatsPage", [
      hash,
      alice.address,
      0,
      100,
    ]);
    const payload = await ethers.provider.call({ to: family.target, data });
    expect(ethers.dataLength(payload)).to.equal(64 + 100 * 32);
    const options = await reader.listVersionOptions(hash, 0, 100);
    const versions = await reader.listPersonVersions(hash, 0, 100);
    const stats = await reader.listVersionEndorsements(hash, 0, 100);
    for (const [i, row] of options.items.entries()) {
      const version = versions[0][i];
      expect(row).to.deep.equal([
        version.versionIndex,
        version.addedBy,
        version.timestamp,
        stats.endorsementCounts[i],
        stats.latestTokenIds[i],
      ]);
    }
    const trace = async (method, args, withStack) => {
      const data = reader.interface.encodeFunctionData(method, args);
      const { structLogs, failed } = await ethers.provider.send("debug_traceCall", [
        { to: reader.target, from: alice.address, data },
        "latest",
        { disableMemory: true, disableStorage: true, disableStack: !withStack },
      ]);
      expect(failed).to.equal(false);
      const calls = [];
      for (const { depth, op, stack } of structLogs) {
        if (op === "SSTORE" || op === "TSTORE") throw new Error("Write during read");
        if (depth !== 1 || !["CALL", "CALLCODE", "DELEGATECALL", "STATICCALL"].includes(op))
          continue;
        expect(op).to.equal("STATICCALL");
        if (withStack)
          expect(stack.at(-2).slice(-40)).to.equal(family.target.slice(2).toLowerCase());
        calls.push(op);
      }
      return calls.length;
    };
    for (const [method, params, count] of [
      ["listOwnedNFTs", (n) => [alice.address, 0, n], 3],
      ["listVersionEndorsements", (n) => [hash, 0, n], 2],
      ["getVersionSummaries", (n) => [Array(n).fill([hash, 1]), alice.address], 1],
    ]) {
      expect(await trace(method, params(1), true)).to.equal(count);
      expect(await trace(method, params(method === "listOwnedNFTs" ? 50 : 100), false)).to.equal(
        count,
      );
    }
  });

  if (process.env.BATCH_COMPARE === "1" || process.env.BATCH_BASELINE_DIR) {
    it("compares the reference deployment and measures wallet reads", async function () {
      this.timeout(600000);
      const { measureBatchReads } = await import("./helpers/batchReadBenchmark.mjs");
      await measureBatchReads(await createFamily(), process.env.BATCH_BASELINE_DIR);
    });
  }
});
