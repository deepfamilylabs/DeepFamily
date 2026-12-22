import "../hardhat-test-setup.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expect } from "chai";
import { AbiCoder, id as hashText, keccak256, MaxUint256, ZeroAddress, ZeroHash } from "ethers";
import hre from "hardhat";
import { encodeStoryRecord, STORY_ENVELOPE_SCHEMA_ID } from "@deepfamily/protocol-core";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import {
  computePersonHash,
  computeProfileIdentityCommitment,
  makeAddPersonPublicSignals,
  makeStubProof,
  makeTestPerson,
  setupStubVerifiers,
  stubMintArgs,
} from "./helpers/testHelper.mjs";

// Random writes update the contracts and a plain JavaScript model side by side. Every Reader
// query must then return the rows derived from that model. Expected rows come from the inputs
// and events of each write, never from another getter, so an error shared by a page and its
// single-record getter still fails here.
const seeds = (process.env.FAMILY_STATEFUL_SEEDS ?? "1,2").split(",").map(Number);
const steps = Number(process.env.FAMILY_STATEFUL_STEPS ?? 60);
assert(
  seeds.every((seed) => Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff),
  "FAMILY_STATEFUL_SEEDS needs nonzero uint32 values",
);
assert(Number.isInteger(steps) && steps >= 0, "FAMILY_STATEFUL_STEPS needs a step count");

const VERIFY_EVERY = 20;
const avatar = readFileSync(new URL("./fixtures/avatar-256.jpg", import.meta.url));
const noBlob = [ZeroHash, ZeroAddress, 0n, 0n];
const noRecord = [noBlob, ZeroHash, ZeroAddress, 0n];
const noVersion = [ZeroHash, ZeroHash, ZeroHash, 0n, 0n, 0n, 0n, ZeroAddress, 0n];

function randomSource(seed) {
  let state = seed;
  return (limit) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state % limit;
  };
}

/** The Reader's page contract. A zero limit returns the total without reporting more rows. */
function pageOf(rows, offset, limit) {
  const total = BigInt(rows.length);
  const start = BigInt(offset) < total ? BigInt(offset) : total;
  const end = start + BigInt(limit) < total ? start + BigInt(limit) : total;
  return [rows.slice(Number(start), Number(end)), total, limit > 0 && end < total, end];
}

/** Lists in the contracts fill the gap with their last entry when one is removed. */
function removeFrom(list, item) {
  list[list.indexOf(item)] = list.at(-1);
  list.pop();
}

async function runSequence(seed) {
  const { ethers } = hre;
  const {
    deepFamily: family,
    deepFamilyReader: reader,
    token: deep,
    lineageIndex,
  } = await hre.networkHelpers.loadFixture(deployIntegratedFixture);
  await setupStubVerifiers(ethers, family);
  const archive = await ethers.getContractAt("DeepFamilyArchive", await reader.ARCHIVE());
  const profileType = family.interface.getFunction("mintPersonVersionNFT").inputs[4];
  const random = randomSource(seed);
  const pick = (items) => items[random(items.length)];

  const signers = await ethers.getSigners();
  const accounts = signers
    .slice(0, 3)
    .map((signer) => ({ signer, address: signer.address, endorsed: [], owned: [] }));
  // Every endorsement pays the latest reward. Fund the accounts so the writes can afford it.
  await hre.networkHelpers.impersonateAccount(family.target);
  await hre.networkHelpers.setBalance(family.target, ethers.parseEther("1"));
  const rewards = deep.connect(await ethers.getSigner(family.target));
  for (const { signer, address } of accounts) {
    for (let i = 0; i < 10; i++) await rewards.mint(address);
    await deep.connect(signer).approve(family.target, MaxUint256);
  }
  await hre.networkHelpers.stopImpersonatingAccount(family.target);
  const people = Array.from({ length: 4 }, (_, i) => {
    const profile = makeTestPerson(`Person ${i}`);
    const commitment = computeProfileIdentityCommitment(ethers, profile);
    // Children are grouped by parent version. Group zero holds an unspecified version.
    return {
      profile,
      commitment,
      hash: computePersonHash(ethers, commitment),
      versions: [],
      children: [[]],
      active: new Map(),
    };
  });
  const tokens = [];
  const versions = () => people.flatMap((person) => person.versions);
  const longest = (items, list) =>
    items.reduce((best, item) => (item[list].length > best[list].length ? item : best));
  /** Half of the removals take the first entry, where an earlier removal may have moved it. */
  const removable = (list) => (random(2) ? list[0] : pick(list));

  const send = async (contract, { signer }, method, ...args) => {
    // An explicit limit avoids running every write twice to estimate its gas.
    const tx = await contract.connect(signer)[method](...args, { gasLimit: 10_000_000 });
    const receipt = await tx.wait();
    const { timestamp } = await ethers.provider.getBlock(receipt.blockNumber);
    return { receipt, timestamp: BigInt(timestamp) };
  };
  const story = (recordType) =>
    encodeStoryRecord({
      title: "",
      content: `Memoir ${random(1000)}`,
      recordType,
      attachmentURI: "",
    });
  // A mint biography and a later record emit the same Archive event.
  const trackRecords = ({ receipt }) => {
    for (const log of receipt.logs.filter(({ address }) => address === archive.target)) {
      const { name, args } = archive.interface.parseLog(log);
      if (name !== "StoryRecordAppended") continue;
      const token = tokens[Number(args.tokenId) - 1];
      token.records.push([args.blob, args.schemaId, args.author, args.timestamp]);
      token.head = args.newHead;
      token.bytes += args.blob.payloadLength;
      token.updatedAt = args.timestamp;
    }
  };

  // Each write returns false when the current records offer no valid target.
  const writes = {
    async addVersion() {
      const account = pick(accounts);
      const person = pick(people);
      const others = people.filter((other) => other !== person);
      let parents;
      do {
        const father = pick([undefined, ...others]);
        const mother = pick([undefined, ...others.filter((other) => other !== father)]);
        const indexIn = (parent) => (parent ? random(parent.versions.length + 1) : 0);
        parents = [father, mother, indexIn(father), indexIn(mother)];
      } while (person.versions.some((row) => row.parents.every((item, i) => item === parents[i])));
      const [father, mother, fatherIndex, motherIndex] = parents;
      const signals = makeAddPersonPublicSignals(person.commitment, account.address, {
        fatherIdentityCommitment: father?.commitment,
        motherIdentityCommitment: mother?.commitment,
      });
      const { timestamp } = await send(
        family,
        account,
        "addPersonVersion",
        makeStubProof(),
        signals,
        fatherIndex,
        motherIndex,
      );
      const version = {
        person,
        parents,
        index: BigInt(person.versions.length + 1),
        endorsements: 0n,
        addedBy: account,
        timestamp,
        tokens: [],
        trusted: [account.address],
        pins: new Map(),
      };
      person.versions.push(version);
      person.children.push([]);
      father?.children[fatherIndex].push([person.hash, version.index]);
      mother?.children[motherIndex].push([person.hash, version.index]);
    },

    async endorse() {
      const fee = await deep.recentReward();
      const account = pick(accounts);
      const version = pick(
        versions().filter((row) => row.person.active.get(account)?.version !== row),
      );
      if (!version || (await deep.balanceOf(account.address)) < fee) return false;
      const { person } = version;
      const token = pick([undefined, ...version.tokens]);
      const tokenId = token?.id ?? 0n;
      const target = [person.hash, version.index, tokenId];
      const { timestamp } = await send(family, account, "endorseVersion", ...target, fee);
      const previous = person.active.get(account);
      if (previous) previous.version.endorsements--;
      else account.endorsed.push(person);
      person.active.set(account, { version, tokenId, timestamp });
      version.endorsements++;
      if (token) token.endorsements++;
    },

    async mint() {
      const account = pick(accounts.filter(({ endorsed }) => endorsed.length));
      if (!account) return false;
      const person = pick(account.endorsed);
      const { version } = person.active.get(account);
      const portrait = random(3) === 0;
      const args = await stubMintArgs(ethers, person.profile, {
        versionIndex: version.index,
        disclosureMask: pick([0, 0b11111, 0b1111111111]),
        nickname: pick(["", "小名", "🌱".repeat(32)]),
        birthPlace: "Suzhou",
        deathYear: 2001,
        deathPlace: "Hangzhou",
        ...(portrait && { avatar }),
        ...(random(2) === 0 && { storyPayload: story(0) }),
      });
      const minted = await send(family, account, "mintPersonVersionNFT", ...args);
      const abi = AbiCoder.defaultAbiCoder();
      const [submitted] = abi.decode([profileType], abi.encode([profileType], [args[4]]));
      const token = {
        id: BigInt(tokens.length + 1),
        version,
        owner: account,
        endorsements: 0n,
        presentation: [submitted.identity.fullName, submitted.nickname, portrait],
        profile: [...submitted, noBlob],
        records: [],
        head: ZeroHash,
        bytes: 0n,
        updatedAt: 0n,
        sealed: false,
      };
      if (portrait) {
        // No event names the pointer. Learn it once and check the bytes it holds.
        const { pointer } = (await reader.getNFTProfile(token.id)).avatar;
        expect(await ethers.provider.getCode(pointer)).to.equal(`0x00${avatar.toString("hex")}`);
        token.profile[4] = [keccak256(avatar), pointer, BigInt(avatar.length), 1n];
      }
      tokens.push(token);
      version.tokens.push(token);
      account.owned.push(token);
      trackRecords(minted);
    },

    async pin() {
      const version = pick(versions().filter((row) => row.tokens.length));
      if (!version) return false;
      const account = pick(accounts);
      const tokenId = pick([0n, ...version.tokens.map(({ id }) => id)]);
      const target = [version.person.hash, version.index, tokenId];
      await send(family, account, "setPinnedTokenId", ...target);
      version.pins.set(account.address, tokenId);
    },

    async transfer() {
      const token = pick(tokens);
      if (!token) return false;
      const { owner } = token;
      const recipient = pick(accounts);
      await send(family, owner, "transferFrom", owner.address, recipient.address, token.id);
      if (recipient === owner) return;
      removeFrom(owner.owned, token);
      recipient.owned.push(token);
      token.owner = recipient;
    },

    async appendRecord() {
      const token = pick(tokens.filter(({ sealed }) => !sealed));
      if (!token) return false;
      const payload = story(1);
      const position = [token.id, token.records.length, token.head];
      const record = [STORY_ENVELOPE_SCHEMA_ID, payload, keccak256(payload)];
      trackRecords(await send(archive, token.owner, "appendStoryRecord", ...position, ...record));
    },

    async sealStory() {
      const token = pick(tokens.filter(({ records, sealed }) => records.length && !sealed));
      if (!token) return false;
      const position = [token.id, token.records.length, token.head];
      const { timestamp } = await send(archive, token.owner, "sealStory", ...position);
      token.sealed = true;
      token.updatedAt = timestamp;
    },

    async trust() {
      // Only a few versions receive additions, so their lists grow long enough to reorder.
      const version = pick(versions().slice(0, 4));
      const account = pick(
        signers.map(({ address }) => address).filter((item) => !version?.trusted.includes(item)),
      );
      if (!version || !account) return false;
      const target = [version.person.hash, version.index, account];
      await send(family, version.addedBy, "addTrustedEndorser", ...target);
      version.trusted.push(account);
    },

    async distrust() {
      const version = longest(versions(), "trusted");
      const account = removable(version.trusted);
      if (!account) return false;
      const target = [version.person.hash, version.index, account];
      await send(family, version.addedBy, "removeTrustedEndorser", ...target);
      removeFrom(version.trusted, account);
    },

    async cancel() {
      const account = longest(accounts, "endorsed");
      const person = removable(account.endorsed);
      if (!person) return false;
      const { version, tokenId } = person.active.get(account);
      const target = [person.hash, version.index, tokenId];
      await send(family, account, "cancelEndorsement", ...target);
      version.endorsements--;
      person.active.delete(account);
      removeFrom(account.endorsed, person);
    },
  };

  const recordRow = ({ person, parents, index, endorsements, addedBy, timestamp }) => [
    person.hash,
    parents[0]?.hash ?? ZeroHash,
    parents[1]?.hash ?? ZeroHash,
    index,
    BigInt(parents[2]),
    BigInt(parents[3]),
    endorsements,
    addedBy.address,
    timestamp,
  ];
  const linkRow = (version) => {
    const [hash, father, mother, index] = recordRow(version);
    return [hash, index, father, mother];
  };
  const latestId = (version) => version.tokens.at(-1)?.id ?? 0n;
  const mintState = (version, viewer) => [
    latestId(version),
    BigInt(version.tokens.length),
    version.pins.get(viewer) ?? 0n,
  ];
  const mintRow = (token) => [token.id, token.owner.address, token.endorsements];
  const storyState = (token) => [
    token.head,
    BigInt(token.records.length),
    token.bytes,
    token.updatedAt,
    token.sealed,
  ];
  const storySummary = (token) => [storyState(token), token.records[0] ?? noRecord];

  const compared = new Set();
  const check = async (method, args, expected) => {
    expect(await reader[method](...args), `${method}(${args})`).to.deep.equal(expected);
    compared.add(method);
  };
  const rejects = (method, args, error) =>
    expect(reader[method](...args), `${method}(${args})`).to.be.revertedWithCustomError(
      reader,
      error,
    );
  /** Compare the whole list, the list after its first row, then a window near a boundary. */
  const checkPages = async (method, key, rows, { cap = 200, viewer = [] } = {}) => {
    for (const start of [0, 1])
      await check(method, [...key, start, cap, ...viewer], pageOf(rows, start, cap));
    const offset = pick([0, 1, rows.length, rows.length + 1, 1n << 64n, MaxUint256]);
    const limit = pick([0, 1, 2, cap, cap + 1]);
    const args = [...key, offset, limit, ...viewer];
    if (limit > cap) await rejects(method, args, "PageSizeExceedsLimit");
    else await check(method, args, pageOf(rows, offset, limit));
  };

  async function verify() {
    const viewers = [ZeroAddress, ...accounts.map(({ address }) => address)];
    for (const { hash, versions: rows, children, active } of people) {
      await checkPages("listPersonVersions", [hash], rows.map(recordRow));
      await checkPages("listVersionLinks", [hash], rows.map(linkRow));
      for (const viewer of viewers)
        await checkPages(
          "listVersionEndorsements",
          [hash],
          rows.map((row) => [row.index, row.endorsements, ...mintState(row, viewer)]),
          { viewer: [viewer] },
        );
      await checkPages(
        "listVersionOptions",
        [hash],
        rows.map((row) => [
          row.index,
          row.addedBy.address,
          row.timestamp,
          row.endorsements,
          latestId(row),
        ]),
      );
      for (const [parentIndex, group] of children.entries())
        await checkPages("listChildren", [hash, parentIndex], group);
      for (const account of accounts) {
        const { version, timestamp } = active.get(account) ?? {};
        await check(
          "getLineageEndorsement",
          [hash, account.address],
          version ? [version.index, version.index, timestamp] : [0n, 0n, 0n],
        );
      }
      const missing = rows.length + 1;
      for (const [method, ...args] of [
        ["getVersionDetails", ZeroAddress],
        ["listVersionTokens", 0, 1],
        ["listTrustedEndorsers", 0, 1],
        ["listChildren", 0, 1],
        ["versionTokenAt", 0],
        ["isVersionEndorsedByAny", []],
      ])
        await rejects(method, [hash, missing, ...args], "InvalidVersionIndex");
    }

    for (const version of versions()) {
      const key = [version.person.hash, version.index];
      for (const viewer of viewers)
        await check(
          "getVersionDetails",
          [...key, viewer],
          [recordRow(version), ...mintState(version, viewer)],
        );
      await checkPages("listVersionTokens", key, version.tokens.map(mintRow));
      await checkPages("listTrustedEndorsers", key, version.trusted);
      const index = random(version.tokens.length + 1);
      const token = version.tokens[index];
      if (token) await check("versionTokenAt", [...key, index], mintRow(token));
      else await rejects("versionTokenAt", [...key, index], "RecordIndexOutOfRange");
      const group = accounts.filter(() => random(2));
      await check(
        "isVersionEndorsedByAny",
        [...key, group.map(({ address }) => address)],
        group.some((account) => version.person.active.get(account)?.version === version),
      );
    }

    for (const account of accounts) {
      await checkPages(
        "listUserEndorsements",
        [account.address],
        account.endorsed.map((person) => {
          const { version, tokenId } = person.active.get(account);
          return [person.hash, version.index, version.endorsements, latestId(version), tokenId];
        }),
      );
      for (const [method, fields] of [
        ["listOwnedNFTs", ({ presentation }) => presentation],
        ["listOwnedRecords", () => ["", "", false]],
      ])
        await checkPages(
          method,
          [account.address],
          account.owned.map((token) => [
            token.id,
            token.version.person.hash,
            token.version.index,
            ...fields(token),
          ]),
          { cap: 50 },
        );
    }

    for (const token of tokens) {
      await check("getNFTProfile", [token.id], token.profile);
      await check(
        "getNFTDetails",
        [token.id],
        [recordRow(token.version), token.profile, token.endorsements],
      );
      await check("getStoryState", [token.id], storyState(token));
      await check("getStorySummaries", [[token.id]], [storySummary(token)]);
      await checkPages("listStoryRecords", [token.id], token.records, { cap: 100 });
      const index = random(token.records.length + 1);
      if (token.records[index])
        await check("getStoryRecordRef", [token.id, index], token.records[index]);
      else await rejects("getStoryRecordRef", [token.id, index], "RecordIndexOutOfRange");
    }

    // Batches keep the requested order, duplicates and gaps for missing versions.
    const requested = Array.from({ length: 40 }, () => pick([undefined, ...versions()]));
    const refs = requested.map((version) =>
      version
        ? [version.person.hash, version.index]
        : pick([
            [pick(people).hash, 0n],
            [pick(people).hash, MaxUint256],
            [hashText("unknown"), 1n],
          ]),
    );
    const records = requested.map((version) => (version ? recordRow(version) : noVersion));
    const links = requested.map((version) =>
      version ? linkRow(version) : [ZeroHash, 0n, ZeroHash, ZeroHash],
    );
    for (const viewer of viewers) {
      const summaries = requested.map((version) =>
        version
          ? [true, version.endorsements, ...mintState(version, viewer)]
          : [false, 0n, 0n, 0n, 0n],
      );
      await check("getVersionSummaries", [refs, viewer], summaries);
      await check("getVersionDetailsBatch", [refs, viewer], [summaries, records]);
    }
    await check("getVersionLinks", [refs], links);
    await check("getLineageSources", [], [family.target, lineageIndex.target]);

    const batch = Array.from({ length: 12 }, () => pick(tokens));
    const ids = batch.map(({ id }) => id);
    await check(
      "getNFTProfiles",
      [ids],
      batch.map(({ profile }) => profile),
    );
    await check("getStorySummaries", [ids], batch.map(storySummary));
    const unminted = BigInt(tokens.length + 1);
    for (const method of ["getNFTProfiles", "getStorySummaries"])
      await rejects(method, [[...ids, unminted]], "ERC721NonexistentToken");
    for (const method of ["getNFTProfile", "getNFTDetails", "getStoryState"])
      await rejects(method, [unminted], "ERC721NonexistentToken");
  }

  const weights = Object.entries({
    addVersion: 4,
    endorse: 6,
    mint: 4,
    trust: 3,
    pin: 2,
    transfer: 2,
    appendRecord: 2,
    sealStory: 1,
    distrust: 2,
    cancel: 3,
  });
  const mix = weights.flatMap(([name, weight]) => Array(weight).fill(name));
  const done = new Set();
  let position = "";
  const write = async (phase, name) => {
    position = `${phase} ${name}`;
    if ((await writes[name]()) !== false) done.add(name);
  };
  try {
    // Open with the whole mix in order, which fills every kind of list.
    for (const name of mix) await write("opening", name);
    await verify();
    for (let step = 1; step <= steps; step++) {
      await write(`step ${step}`, pick(mix));
      if (step % VERIFY_EVERY === 0 || step === steps) await verify();
    }
    assert.equal(done.size, weights.length, "every kind of write must run");
    // Constants and bindings are upper case. Any other Reader function needs modeled rows.
    const queries = reader.interface.fragments
      .filter(({ type, name }) => type === "function" && /^[a-z]/.test(name))
      .map(({ name }) => name);
    expect([...compared], "every Reader query must be modeled").to.have.members(queries);
  } catch (error) {
    error.message = `seed=${seed} after ${position}: ${error.message}`;
    throw error;
  }
}

describe("DeepFamily reads against an independent model", function () {
  this.timeout(600_000);
  for (const seed of seeds) {
    it(`returns the modeled rows from every query across ${steps} random writes (seed ${seed})`, () =>
      runSequence(seed));
  }
});
