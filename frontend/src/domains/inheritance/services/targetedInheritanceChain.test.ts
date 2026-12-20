import { describe, expect, it, vi } from "vitest";
import { Interface } from "ethers";
import {
  SNARK_SCALAR_FIELD,
  hashLineageNodes,
  computeLineageEndorsementLeaf,
  computeLineageParentsDigest,
  computeLineageTrustedLeaf,
  createLineageTree,
  buildLineageMerkleProof,
  wrapIdentityCommitmentAsPersonHash,
} from "@deepfamily/protocol-core";
import DeepFamily from "../../../abi/DeepFamily.json";
import { findHeirLegitimacy } from "./inheritanceChain";
import { loadTargetedLineageSnapshot } from "./targetedInheritanceChain";
import {
  listShieldedFundingChildren,
  listShieldedFundingParentVersions,
} from "./shieldedFundingFamily";
const INDEX = "0x0000000000000000000000000000000000000011",
  FAMILY = "0x0000000000000000000000000000000000000022",
  ACCOUNT = "0x0000000000000000000000000000000000000033";
const ROOT_IC = 1000n,
  HEIR_IC = 2000n;
const ROOT = wrapIdentityCommitmentAsPersonHash(ROOT_IC).toLowerCase(),
  HEIR = wrapIdentityCommitmentAsPersonHash(HEIR_IC).toLowerCase();
const ZERO = `0x${"00".repeat(32)}`,
  HASH = `0x${"aa".repeat(32)}`;
const iface = new Interface(DeepFamily.abi);
const digest = computeLineageParentsDigest({
  fatherIdentityCommitment: ROOT_IC,
  motherIdentityCommitment: 0n,
});
const endorsement = computeLineageEndorsementLeaf({
  identityCommitment: HEIR_IC,
  parentsDigest: digest,
  versionIndex: 1,
  endorser: ACCOUNT,
  writtenAt: 100n,
});
const trusted = computeLineageTrustedLeaf({
  rootIdentityCommitment: ROOT_IC,
  rootVersionIndex: 1,
  account: ACCOUNT,
});
function event(version = 1, at = 100, block = 4) {
  return {
    ...iface.encodeEventLog(iface.getEvent("PersonVersionEndorsed")!, [
      HEIR,
      ACCOUNT,
      version,
      0n,
      ACCOUNT,
      0,
      ACCOUNT,
      0,
      0,
      at,
    ]),
    address: FAMILY,
    blockNumber: block,
    index: 1,
    removed: false,
  };
}
function fixture() {
  const trees = [
    createLineageTree([99n, endorsement, 98n]),
    createLineageTree([trusted, 97n, 96n]),
  ];
  const logs = [event()];
  const provider = {
    getNetwork: vi.fn(async () => ({ chainId: 31337n })),
    getBlockNumber: vi.fn(async () => 10),
    getBlock: vi.fn(async (_block?: number) => ({ hash: HASH, timestamp: 1000 })),
    getLogs: vi.fn(
      async (filter: {
        fromBlock: number;
        toBlock: number;
        topics: readonly (string | readonly string[] | null)[];
      }) =>
        logs.filter(
          (log) => log.blockNumber >= filter.fromBlock && log.blockNumber <= filter.toBlock,
        ),
    ),
  };
  const counts = {
    versions: vi.fn(async (_person?: string) => 1n),
    trusted: vi.fn(async (_person?: string, _version?: number) => 1n),
    children: vi.fn(async (_person?: string, _version?: number) => 1n),
  };
  const record = (personHash: string, versionIndex: number) => ({
    personHash, versionIndex: BigInt(versionIndex),
    fatherHash: personHash === HEIR ? ROOT : ZERO,
    motherHash: ZERO as string,
  });
  const window = (total: bigint, offset: number, limit: number) => {
    const end = Math.min(Number(total), offset + limit);
    return { length: end - offset, hasMore: end < total, nextOffset: BigInt(end) };
  };
  const index = {
    runner: { provider },
    getAddress: async () => INDEX,
    DEEP_FAMILY: vi.fn(async (_options?: unknown) => FAMILY),
    root: vi.fn(async (id: number, _options?: unknown) => trees[id].root),
    size: vi.fn(async (id: number, _options?: unknown) => trees[id].sizeBigInt),
    currentCheckpointId: vi.fn(async (_options?: unknown) => 7n),
    getCheckpoint: vi.fn(async (_id?: bigint, _options?: unknown) => ({
      endorsementRoot: trees[0].root,
      trustedRoot: trees[1].root,
      createdAt: 900n,
      retiredAt: 0n,
    })),
    identityCommitmentOf: vi.fn(
      async (person: string, _options?: unknown): Promise<bigint> =>
        person === ROOT ? ROOT_IC : person === HEIR ? HEIR_IC : 0n,
    ),
    versionParents: vi.fn(async (person: string, _version?: number, _options?: unknown) => ({
      identitySuiteId: 1n,
      fatherIdentityCommitment: person === HEIR ? ROOT_IC : 0n,
      motherIdentityCommitment: 0n,
    })),
    parentsDigestOf: vi.fn(async (person: string, _version?: number, _options?: unknown) =>
      computeLineageParentsDigest({
        fatherIdentityCommitment: person === HEIR ? ROOT_IC : 0n,
        motherIdentityCommitment: 0n,
      }),
    ),
    trustedLeafIndex: vi.fn(
      async (_person?: string, _version?: number, _account?: string, _options?: unknown) => ({
        exists: true,
        leafIndex: 0n,
      }),
    ),
    endorsementLeafIndex: vi.fn(
      async (_person?: string, _account?: string, _options?: unknown) => ({
        exists: true,
        leafIndex: 1n,
      }),
    ),
    getMerkleProof: vi.fn(async (id: number, slot: bigint, _options?: unknown) => {
      const proof = trees[id].generateProof(slot);
      return {
        leaf: proof.leaf,
        proofRoot: proof.root,
        proofIndex: proof.index,
        proofDepth: proof.siblings.length,
        siblings: proof.siblings,
      };
    }),
  };
  const reader = {
    runner: { provider },
    getLineageSources: vi.fn(async (_options?: unknown) => ({ family: FAMILY, index: INDEX })),
    getLineageEndorsement: vi.fn(async (_person: string, _account: string, _options: unknown) => ({
      familyVersion: 1n, indexedVersion: 1n, writtenAt: 100n,
    })),
    getVersionLinks: vi.fn(async (refs: { personHash: string; versionIndex: number }[], _options: unknown) =>
      refs.map(({ personHash, versionIndex }) => record(personHash, versionIndex)),
    ),
    listVersionLinks: vi.fn(async (hash: string, offset: number, limit: number, _options: unknown) => {
      const totalVersions = await counts.versions(hash);
      const { length, ...windowInfo } = window(totalVersions, offset, limit);
      const versions = Array.from({ length }, (_, i) => record(hash, offset + i + 1));
      return { ...windowInfo, totalVersions, links: versions };
    }),
    listTrustedEndorsers: vi.fn(async (hash: string, v: number, offset: number, limit: number, _options: unknown) => {
      const totalCount = await counts.trusted(hash, v);
      const { length, ...windowInfo } = window(totalCount, offset, limit);
      return { ...windowInfo, totalCount, accounts: Array.from({ length }, () => ACCOUNT) };
    }),
    listChildren: vi.fn(async (hash: string, v: number, offset: number, limit: number, _options: unknown) => {
      const totalCount = await counts.children(hash, v);
      const { length, ...windowInfo } = window(totalCount, offset, limit);
      return {
        ...windowInfo, totalCount,
        items: Array.from({ length }, () => ({ childHash: HEIR, childVersionIndex: 1n })),
      };
    }),
  };
  const source = { reader: reader as any, familyAddress: FAMILY };
  const eligibility = [
    { heirIdentityCommitment: HEIR_IC, rootIdentityCommitment: ROOT_IC, rootVersionIndex: 1 },
  ];
  const load = (request: Parameters<typeof loadTargetedLineageSnapshot>[2] = { eligibility }) =>
    loadTargetedLineageSnapshot(index as any, source, request);
  return { provider, index, reader, source, counts, trees, logs, eligibility, load };
}
describe("targeted on-chain lineage paths", () => {
  it("loads funding choices and authenticated paths without global tree replay", async () => {
    const f = fixture(),
      snapshot = await f.load({ parentIdentityCommitments: [ROOT_IC] });
    expect(
      listShieldedFundingParentVersions({ snapshot, parentIdentityCommitment: ROOT_IC }),
    ).toEqual([1]);
    expect(
      listShieldedFundingChildren({
        snapshot,
        parentIdentityCommitment: ROOT_IC,
        parentVersions: [1],
        asOf: 1000n,
      }),
    ).toEqual([{ personHash: HEIR, identitySuiteId: 1, rootVersionIndex: 1, eligible: true }]);
    const found = findHeirLegitimacy({
      snapshot,
      heir: { personHash: HEIR, identityCommitment: HEIR_IC },
      root: { identityCommitment: ROOT_IC },
      rootVersionIndex: 1,
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      endorsementLeafIndex: 1n,
      trustedLeafIndex: 0n,
      writtenAt: 100n,
    });
    expect(buildLineageMerkleProof(snapshot.endorsementTree, 1n)).toMatchObject({
      root: f.trees[0].root,
      leaf: endorsement,
    });
    expect(snapshot.endorsementTree.sizeBigInt).toBe(3n);
    expect(snapshot.endorsementTree.leaves).toEqual([endorsement]);
    expect(() => snapshot.endorsementTree.generateProof(0n)).toThrow("not requested");
    expect(f.provider.getLogs).not.toHaveBeenCalled();
  });
  it("loads a selected Claim or Fund qualification without children or unrelated versions", async () => {
    const f = fixture(),
      snapshot = await f.load();
    expect(snapshot.versions.get(HEIR)).toHaveLength(1);
    expect(f.reader.listVersionLinks).not.toHaveBeenCalled();
    expect(f.reader.listChildren).not.toHaveBeenCalled();
    expect(f.reader.getVersionLinks).toHaveBeenCalledTimes(2);
    expect(snapshot).toMatchObject({
      blockNumber: 10,
      checkpointId: 7n,
      timestamp: 1000n,
      blockHash: HASH,
    });
  });
  it("pages children and reads repeated version references only once at the selected block", async () => {
    const f = fixture();
    f.counts.children.mockImplementation(async (_, v) => v === 0 ? 201n : 0n);
    await f.load({ parentIdentityCommitments: [ROOT_IC], blockNumber: 9 });
    expect(f.reader.listChildren.mock.calls).toEqual([
      [ROOT, 0, 0, 200, { blockTag: 9 }],
      [ROOT, 0, 200, 200, { blockTag: 9 }],
      [ROOT, 1, 0, 200, { blockTag: 9 }],
    ]);
    expect(f.reader.listVersionLinks.mock.calls).toEqual([[ROOT, 0, 200, { blockTag: 9 }]]);
    expect(f.reader.listTrustedEndorsers.mock.calls).toEqual([[ROOT, 1, 0, 200, { blockTag: 9 }]]);
    expect(f.reader.getLineageEndorsement.mock.calls).toEqual([[HEIR, ACCOUNT, { blockTag: 9 }]]);
    expect(f.reader.getVersionLinks.mock.calls.map(([refs]) => refs)).toEqual([
      [{ personHash: HEIR, versionIndex: 1 }],
    ]);
  });

  it("pages all selected parent versions without redundant lookups or per-version counts", async () => {
    const f = fixture();
    f.counts.versions.mockResolvedValue(201n);
    f.counts.trusted.mockResolvedValue(0n);
    const snapshot = await f.load({ parentIdentityCommitments: [ROOT_IC], includeChildren: false });
    expect(snapshot.versions.get(ROOT)?.map((v) => v.versionIndex)).toEqual(
      Array.from({ length: 201 }, (_, i) => i + 1),
    );
    expect(f.reader.listVersionLinks.mock.calls.map((args) => args[1])).toEqual([0, 200]);
    expect(f.reader.listTrustedEndorsers).toHaveBeenCalledTimes(201);
    expect(f.index.identityCommitmentOf).toHaveBeenCalledTimes(1);
    expect(f.reader.getVersionLinks).not.toHaveBeenCalled();
    expect(f.reader.listChildren).not.toHaveBeenCalled();
  });

  it("rejects incomplete child pages and missing versions", async () => {
    const f = fixture();
    f.reader.listChildren.mockResolvedValueOnce({
      items: [], totalCount: 1n, nextOffset: 1n, hasMore: false,
    });
    await expect(f.load({ parentIdentityCommitments: [ROOT_IC] })).rejects.toMatchObject({ code: "snapshotMismatch" });
    f.reader.getVersionLinks.mockResolvedValueOnce([]);
    await expect(f.load()).rejects.toMatchObject({ code: "snapshotMismatch" });
    f.reader.getVersionLinks.mockResolvedValueOnce([{
      personHash: ZERO, versionIndex: 0n, fatherHash: ZERO, motherHash: ZERO,
    }]);
    await expect(f.load()).rejects.toMatchObject({ code: "snapshotMismatch" });
  });

  it.each(["total", "cursor", "hasMore"])("rejects a shifting page %s", async (problem) => {
    const f = fixture();
    f.counts.children.mockResolvedValue(201n);
    const list = f.reader.listChildren.getMockImplementation()!;
    f.reader.listChildren.mockImplementation(async (...args) => {
      const page = await list(...args);
      if (args[2] === 200) {
        if (problem === "total") page.totalCount++;
        if (problem === "cursor") page.nextOffset = 200n;
        if (problem === "hasMore") page.hasMore = true;
      }
      return page;
    });
    await expect(f.load({ parentIdentityCommitments: [ROOT_IC] })).rejects.toMatchObject({ code: "snapshotMismatch" });
    expect(f.reader.listChildren).toHaveBeenCalledTimes(2);
  });

  it("supports parent selection with child enumeration disabled", async () => {
    const f = fixture();
    await f.load({
      parentIdentityCommitments: [ROOT_IC],
      includeChildren: false,
      eligibility: f.eligibility,
    });
    expect(f.reader.listChildren).not.toHaveBeenCalled();
  });
  it("fixes every metadata and proof read to one block and rechecks its anchor", async () => {
    const f = fixture();
    await f.load({ parentIdentityCommitments: [ROOT_IC], eligibility: f.eligibility, blockNumber: 9 });
    for (const method of [
      f.reader.getLineageSources,
      f.reader.listVersionLinks,
      f.reader.getVersionLinks,
      f.reader.listTrustedEndorsers,
      f.reader.listChildren,
      f.reader.getLineageEndorsement,
      f.index.DEEP_FAMILY,
      f.index.root,
      f.index.size,
      f.index.currentCheckpointId,
      f.index.getCheckpoint,
      f.index.identityCommitmentOf,
      f.index.parentsDigestOf,
      f.index.versionParents,
      f.index.trustedLeafIndex,
      f.index.endorsementLeafIndex,
      f.index.getMerkleProof,
    ])
      for (const args of method.mock.calls) expect(args[args.length - 1]).toEqual({ blockTag: 9 });
    expect(f.provider.getBlock.mock.calls.map((args) => args[0])).toEqual([9, 9]);
    expect(f.provider.getLogs).not.toHaveBeenCalled();
  });
  it("treats cancelled endorsements as ineligible without scanning former events", async () => {
    const f = fixture();
    f.reader.getLineageEndorsement.mockResolvedValue({ familyVersion: 0n, indexedVersion: 0n, writtenAt: 0n });
    f.trees[0].update(1n, 0n);
    const snapshot = await f.load();
    expect(
      findHeirLegitimacy({
        snapshot,
        heir: { personHash: HEIR, identityCommitment: HEIR_IC },
        root: { identityCommitment: ROOT_IC },
        rootVersionIndex: 1,
      }),
    ).toEqual([]);
    expect(f.provider.getLogs).not.toHaveBeenCalled();
  });
  it("binds replacement endorsements to the current version and timestamp", async () => {
    const f = fixture();
    f.trees[0].update(
      1n,
      computeLineageEndorsementLeaf({
        identityCommitment: HEIR_IC,
        parentsDigest: digest,
        versionIndex: 2,
        endorser: ACCOUNT,
        writtenAt: 200n,
      }),
    );
    f.reader.getLineageEndorsement.mockResolvedValue({ familyVersion: 2n, indexedVersion: 2n, writtenAt: 200n });
    f.logs.push(event(2, 200, 8));
    const snapshot = await f.load();
    expect(snapshot.endorsements.get(HEIR)?.get(ACCOUNT)).toEqual({
      versionIndex: 2,
      timestamp: 200n,
    });
    expect(snapshot.versions.get(HEIR)?.map((v) => v.versionIndex)).toEqual([2]);
  });
  it.each(["root", "leaf", "sibling", "index", "depth", "field", "overlong"])(
    "rejects a forged %s in a proof response",
    async (attack) => {
      const f = fixture(),
        original = f.index.getMerkleProof.getMockImplementation()!;
      f.index.getMerkleProof.mockImplementation(async (...args) => {
        const proof = await original(...args);
        if (attack === "root") proof.proofRoot += 1n;
        if (attack === "leaf") proof.leaf! += 1n;
        if (attack === "sibling") proof.siblings[0] += 1n;
        if (attack === "index") proof.proofIndex = Number(proof.proofIndex) ^ 1;
        if (attack === "depth") proof.proofDepth++;
        if (attack === "field") proof.siblings[0] = SNARK_SCALAR_FIELD;
        if (attack === "overlong") proof.siblings = Array(65).fill(1n);
        return proof;
      });
      await expect(f.load()).rejects.toThrow();
    },
  );
  it.each([
    "checkpoint",
    "retired checkpoint",
    "future checkpoint",
    "binding",
    "reader family",
    "reader index",
    "person hash",
    "parents",
  ])("rejects inconsistent %s metadata", async (attack) => {
    const f = fixture();
    if (attack === "checkpoint")
      f.index.getCheckpoint.mockResolvedValue({
        endorsementRoot: 3n,
        trustedRoot: f.trees[1].root,
        createdAt: 900n,
        retiredAt: 0n,
      });
    if (attack === "retired checkpoint")
      f.index.getCheckpoint.mockResolvedValue({
        endorsementRoot: f.trees[0].root,
        trustedRoot: f.trees[1].root,
        createdAt: 900n,
        retiredAt: 950n,
      });
    if (attack === "future checkpoint")
      f.index.getCheckpoint.mockResolvedValue({
        endorsementRoot: f.trees[0].root,
        trustedRoot: f.trees[1].root,
        createdAt: 1001n,
        retiredAt: 0n,
      });
    if (attack === "binding") f.index.DEEP_FAMILY.mockResolvedValue(INDEX);
    if (attack === "reader family") f.reader.getLineageSources.mockResolvedValue({ family: INDEX, index: INDEX });
    if (attack === "reader index") f.reader.getLineageSources.mockResolvedValue({ family: FAMILY, index: FAMILY });
    if (attack === "person hash") f.index.identityCommitmentOf.mockResolvedValue(777n);
    if (attack === "parents") f.index.parentsDigestOf.mockResolvedValue(8n);
    await expect(f.load()).rejects.toMatchObject({ code: "snapshotMismatch" });
  });
  it("rejects a Reader from another chain or block", async () => {
    const f = fixture();
    f.reader.runner.provider = { ...f.provider, getNetwork: vi.fn(async () => ({ chainId: 1n })) };
    await expect(f.load()).rejects.toMatchObject({ code: "snapshotMismatch" });
    expect(f.reader.getVersionLinks).not.toHaveBeenCalled();
    f.reader.runner.provider = { ...f.provider, getBlock: vi.fn(async () => ({ hash: ZERO, timestamp: 1000 })) };
    await expect(f.load()).rejects.toMatchObject({ code: "snapshotMismatch" });
  });
  it("rejects reorganized candidates and allows a fresh retry", async () => {
    const f = fixture();
    f.provider.getBlock
      .mockResolvedValueOnce({ hash: HASH, timestamp: 1000 })
      .mockResolvedValueOnce({ hash: ZERO, timestamp: 1000 });
    await expect(f.load()).rejects.toThrow("reorganized");
    await expect(f.load()).resolves.toMatchObject({ blockHash: HASH });
  });
  it.each(["versions", "children", "trusted"])(
    "fails explicitly at its %s limit without hiding eligibility",
    async (limit) => {
      const f = fixture();
      let request: Parameters<typeof loadTargetedLineageSnapshot>[2] = {
        parentIdentityCommitments: [ROOT_IC],
        limits: { records: 20 },
      };
      if (limit === "versions") f.counts.versions.mockResolvedValue(1000n);
      if (limit === "children") f.counts.children.mockResolvedValue(1000n);
      if (limit === "trusted") f.counts.trusted.mockResolvedValue(1000n);
      await expect(f.load(request)).rejects.toMatchObject({ code: "lineageSnapshotLimit" });
    },
  );
  it("fails incompatible for an Reader without indexed metadata instead of replaying history", async () => {
    const f = fixture();
    await expect(
      loadTargetedLineageSnapshot(
        f.index as any,
        { ...f.source, reader: { ...f.reader, getLineageEndorsement: undefined } as any },
        { eligibility: f.eligibility },
      ),
    ).rejects.toMatchObject({ code: "lineageIncompatible" });
    expect(f.provider.getLogs).not.toHaveBeenCalled();
  });
  it.each(["wrong version", "wrong timestamp", "future timestamp", "uncleared timestamp"])(
    "rejects %s endorsement metadata",
    async (attack) => {
      const f = fixture();
      if (attack === "wrong version")
        f.reader.getLineageEndorsement.mockResolvedValue({ familyVersion: 1n, indexedVersion: 2n, writtenAt: 100n });
      if (attack === "wrong timestamp")
        f.reader.getLineageEndorsement.mockResolvedValue({ familyVersion: 1n, indexedVersion: 1n, writtenAt: 101n });
      if (attack === "future timestamp")
        f.reader.getLineageEndorsement.mockResolvedValue({ familyVersion: 1n, indexedVersion: 1n, writtenAt: 1001n });
      if (attack === "uncleared timestamp") {
        f.reader.getLineageEndorsement.mockResolvedValue({ familyVersion: 0n, indexedVersion: 0n, writtenAt: 100n });
      }
      await expect(f.load()).rejects.toMatchObject({ code: "snapshotMismatch" });
    },
  );
  it("retains an unregistered co-parent opening without requiring that parent's own record", async () => {
    const f = fixture(),
      otherIdentity = 3000n,
      otherHash = wrapIdentityCommitmentAsPersonHash(otherIdentity).toLowerCase();
    const originalRecord = f.reader.getVersionLinks.getMockImplementation()!;
    const originalParents = f.index.versionParents.getMockImplementation()!;
    f.reader.getVersionLinks.mockImplementation(async (...args) => {
      const rows = await originalRecord(...args);
      return rows.map((row) => ({
        ...row, motherHash: row.personHash === HEIR ? otherHash : ZERO,
      }));
    });
    f.index.versionParents.mockImplementation(async (...args) => ({
      ...(await originalParents(...args)),
      motherIdentityCommitment: args[0] === HEIR ? otherIdentity : 0n,
    }));
    const otherDigest = computeLineageParentsDigest({
      fatherIdentityCommitment: ROOT_IC,
      motherIdentityCommitment: otherIdentity,
    });
    f.index.parentsDigestOf.mockImplementation(async (person) =>
      person === HEIR
        ? otherDigest
        : computeLineageParentsDigest({
            fatherIdentityCommitment: 0n,
            motherIdentityCommitment: 0n,
          }),
    );
    f.trees[0].update(
      1n,
      computeLineageEndorsementLeaf({
        identityCommitment: HEIR_IC,
        parentsDigest: otherDigest,
        versionIndex: 1,
        endorser: ACCOUNT,
        writtenAt: 100n,
      }),
    );
    const snapshot = await f.load();
    expect(snapshot.versions.get(HEIR)?.[0].motherIdentityCommitment).toBe(otherIdentity);
    expect(f.index.identityCommitmentOf.mock.calls.every((args) => args[0] !== otherHash)).toBe(
      true,
    );
    expect(
      findHeirLegitimacy({
        snapshot,
        heir: { personHash: HEIR, identityCommitment: HEIR_IC },
        root: { identityCommitment: ROOT_IC },
        rootVersionIndex: 1,
      }),
    ).toHaveLength(1);
  });
  it("includes the unspecified parent-version child bucket in funding choices", async () => {
    const f = fixture();
    f.counts.children.mockImplementation(async (_person, version) =>
      version === 0 ? 1n : 0n,
    );
    const snapshot = await f.load({ parentIdentityCommitments: [ROOT_IC] });
    expect(f.reader.listChildren.mock.calls.map((args) => args[1])).toEqual([0, 1]);
    expect(
      listShieldedFundingChildren({
        snapshot,
        parentIdentityCommitment: ROOT_IC,
        parentVersions: [1],
        asOf: 1000n,
      }),
    ).toEqual([{ personHash: HEIR, identitySuiteId: 1, rootVersionIndex: 1, eligible: true }]);
  });
  it("does not restrict child qualification to the bucket's parent version", async () => {
    const f = fixture();
    f.counts.versions.mockImplementation(async (person) => (person === ROOT ? 2n : 1n));
    f.counts.children.mockImplementation(async (_person, version) =>
      version === 1 ? 1n : 0n,
    );
    f.counts.trusted.mockImplementation(async (_person, version) =>
      version === 2 ? 1n : 0n,
    );
    const trustedV2 = computeLineageTrustedLeaf({
      rootIdentityCommitment: ROOT_IC,
      rootVersionIndex: 2,
      account: ACCOUNT,
    });
    f.trees[1].update(0n, trustedV2);
    const snapshot = await f.load({ parentIdentityCommitments: [ROOT_IC] });
    expect(
      listShieldedFundingChildren({
        snapshot,
        parentIdentityCommitment: ROOT_IC,
        parentVersions: [2],
        asOf: 1000n,
      }),
    ).toEqual([{ personHash: HEIR, identitySuiteId: 1, rootVersionIndex: 2, eligible: true }]);
  });
  it("uses bounded paths when the global trees have over a trillion leaf slots", async () => {
    const f = fixture(),
      size = 1n << 40n,
      siblings = Array<bigint>(40).fill(7n);
    const fold = (leaf: bigint, index: bigint) =>
      siblings.reduce(
        (node, sibling, level) =>
          (index >> BigInt(level)) & 1n
            ? hashLineageNodes(sibling, node)
            : hashLineageNodes(node, sibling),
        leaf,
      );
    const roots = [fold(endorsement, 1n), fold(trusted, 0n)];
    f.index.size.mockResolvedValue(size);
    f.index.root.mockImplementation(async (id) => roots[id]);
    f.index.getCheckpoint.mockResolvedValue({
      endorsementRoot: roots[0],
      trustedRoot: roots[1],
      createdAt: 900n,
      retiredAt: 0n,
    });
    f.index.getMerkleProof.mockImplementation(async (id, index) => ({
      leaf: id === 0 ? endorsement : trusted,
      proofRoot: roots[id],
      proofIndex: index,
      proofDepth: 40,
      siblings: [...siblings],
    }));
    const snapshot = await f.load();
    expect(snapshot.endorsementTree.sizeBigInt).toBe(size);
    expect(snapshot.endorsementTree.leaves).toHaveLength(1);
    expect(f.index.getMerkleProof).toHaveBeenCalledTimes(2);
    expect(f.provider.getLogs).not.toHaveBeenCalled();
    expect(buildLineageMerkleProof(snapshot.endorsementTree, 1n).depth).toBe(40);
  });
  it("rejects missing current parent-opening support without falling back to logs", async () => {
    const f = fixture();
    await expect(
      loadTargetedLineageSnapshot(
        { ...f.index, versionParents: undefined } as any,
        f.source,
        { eligibility: f.eligibility },
      ),
    ).rejects.toMatchObject({ code: "lineageIncompatible" });
    expect(f.provider.getLogs).not.toHaveBeenCalled();
  });
  it("isolates proof arrays and clone copies, and refuses mutation APIs", async () => {
    const f = fixture(),
      first = await f.load(),
      proof = first.endorsementTree.generateProof(1n);
    proof.siblings[0] = 0n;
    expect(first.endorsementTree.generateProof(1n).siblings[0]).not.toBe(0n);
    const clone = first.endorsementTree.clone();
    expect(clone).not.toBe(first.endorsementTree);
    expect(clone.generateProof(1n)).toEqual(first.endorsementTree.generateProof(1n));
    expect(() => clone.update(1n, 1n)).toThrow("read-only");
    expect(() => clone.insert(1n)).toThrow("read-only");
    first.versions.clear();
    first.endorsements.clear();
    const second = await f.load();
    expect(second.versions.size).toBe(2);
    expect(second.endorsements.get(HEIR)?.has(ACCOUNT)).toBe(true);
  });
});
