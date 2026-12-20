import {
  SNARK_SCALAR_FIELD,
  buildLineageMerkleProofFromPath,
  computeLineageEndorsementLeaf,
  computeLineageParentsDigest,
  computeLineageTrustedLeaf,
  wrapIdentityCommitmentAsPersonHash,
  type LineageTree,
} from "@deepfamily/protocol-core";
import { getAddress, isError, type BigNumberish, type ethers } from "ethers";
import { InheritanceError } from "../model/inheritanceErrors";
import type { IndexedVersion, LineageSnapshot } from "./inheritanceChain";

export type TargetedLineageRequest = {
  /** Load this parent's versions for the funding selector. No other people's versions are enumerated. */
  parentIdentityCommitments?: readonly bigint[];
  /** Include the selected parents' children; false for an already-selected funding destination. */
  includeChildren?: boolean;
  /** Explicit budget or funding qualifications, without enumerating unrelated children. */
  eligibility?: readonly {
    heirIdentityCommitment: bigint;
    rootIdentityCommitment: bigint;
    rootVersionIndex: number;
  }[];
  blockNumber?: number;
  limits?: { records?: number };
};

export class LineageSnapshotLimitError extends Error {
  readonly code = "lineageSnapshotLimit";
  constructor() {
    super(
      "The selected family records exceed this scan's limit. Narrow the family or increase the explicit scan limit.",
    );
    this.name = "LineageSnapshotLimitError";
  }
}

type Path = { root: bigint; leaf: bigint; index: bigint; siblings: bigint[] };
const lower = (value: unknown) => String(value).toLowerCase();
function fail(message: string): never {
  throw new InheritanceError("snapshotMismatch", message);
}
const field = (value: unknown) => {
  const result = BigInt(value as bigint);
  if (result < 0n || result >= SNARK_SCALAR_FIELD) fail("Invalid lineage field element");
  return result;
};
const boundedInteger = (value: unknown, maximum: number, label: string, minimum = 0) => {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < minimum || result > maximum)
    fail(`Invalid lineage ${label}`);
  return result;
};
const copyPath = (path: Path): Path => ({ ...path, siblings: [...path.siblings] });

/** Only authenticated, explicitly requested leaves exist in this local view of the global tree. */
export class RequestedLineagePaths implements LineageTree {
  readonly #paths = new Map<bigint, Path>();
  readonly #indices = new Map<bigint, bigint>();
  constructor(
    readonly root: bigint,
    readonly sizeBigInt: bigint,
  ) {}
  get size() {
    return this.sizeBigInt <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(this.sizeBigInt)
      : this.sizeBigInt;
  }
  get depth() {
    return this.sizeBigInt <= 1n ? 0 : (this.sizeBigInt - 1n).toString(2).length;
  }
  get leaves() {
    return [...this.#paths.values()].map((path) => path.leaf);
  }
  clone() {
    const clone = new RequestedLineagePaths(this.root, this.sizeBigInt);
    for (const [index, path] of this.#paths) clone.add(index, path);
    return clone;
  }
  insert(): never {
    throw new Error("A requested lineage path snapshot is read-only");
  }
  update(): never {
    throw new Error("A requested lineage path snapshot is read-only");
  }
  indexOf(leaf: bigint) {
    return this.#indices.get(leaf) ?? -1;
  }
  getNode(): never {
    throw new Error("A requested lineage snapshot does not expose a complete node store");
  }
  exportNodes(): never {
    throw new Error("A requested lineage snapshot cannot export a complete tree");
  }
  generateProof(index: BigNumberish): Path {
    const path = this.#paths.get(BigInt(index.toString()));
    if (!path) throw new Error("This lineage path was not requested or authenticated");
    return copyPath(path);
  }
  add(index: bigint, path: Path) {
    const previous = this.#paths.get(index);
    if (previous && previous.leaf !== path.leaf) throw new Error("Conflicting authenticated lineage paths");
    this.#paths.set(index, copyPath(path));
    const found = this.#indices.get(path.leaf);
    if (found === undefined || index < found) this.#indices.set(path.leaf, index);
  }
}

/**
 * Reads only selected family metadata and current on-chain Merkle paths. RPC operators can see
 * the queried people and endorsers. No global LeafWritten or VersionIndexed replay is used.
 * Endorsement version and timestamp are read from the index at that same block.
 */
export async function loadTargetedLineageSnapshot(
  lineageIndex: ethers.Contract,
  { reader, familyAddress }: { reader: ethers.Contract; familyAddress: string },
  request: TargetedLineageRequest,
): Promise<LineageSnapshot> {
  const provider = lineageIndex.runner?.provider;
  const readerProvider = reader.runner?.provider;
  if (!provider || !readerProvider) throw new Error("Lineage contracts have no provider");
  const [network, readerNetwork, head, indexAddress] = await Promise.all([
    provider.getNetwork(),
    readerProvider === provider ? undefined : readerProvider.getNetwork(),
    provider.getBlockNumber(),
    lineageIndex.getAddress(),
  ]);
  if (readerNetwork && readerNetwork.chainId !== network.chainId)
    fail("Reader provider uses another chain");
  const blockNumber = boundedInteger(
    request.blockNumber ?? head,
    Number.MAX_SAFE_INTEGER,
    "block number",
  );
  if (blockNumber > head) fail("Lineage snapshot is ahead of the chain");
  const anchor = await provider.getBlock(blockNumber);
  if (!anchor?.hash) fail("Lineage snapshot block is unavailable");
  const overrides = { blockTag: blockNumber };
  const recordLimit = boundedInteger(request.limits?.records ?? 2000, 100_000, "record limit", 1);
  if (
    typeof reader.getLineageEndorsement !== "function" ||
    typeof lineageIndex.versionParents !== "function"
  ) {
    throw new InheritanceError(
      "lineageIncompatible",
      "The lineage index does not support current endorsement metadata and parent openings.",
    );
  }
  let remaining = recordLimit;
  const charge = (count = 1) => {
    if (count > remaining) throw new LineageSnapshotLimitError();
    remaining -= count;
  };
  const [boundFamily, sources, roots, sizes] = await Promise.all([
    lineageIndex.DEEP_FAMILY(overrides),
    reader.getLineageSources(overrides),
    Promise.all([0, 1].map((id) => lineageIndex.root(id, overrides).then(field))),
    Promise.all(
      [0, 1].map((id) =>
        lineageIndex.size(id, overrides).then((value: unknown) => {
          const size = BigInt(value as bigint);
          if (size < 0n || size > 1n << 64n) fail("Invalid lineage tree size");
          return size;
        }),
      ),
    ),
  ]);
  if (
    lower(boundFamily) !== lower(familyAddress) ||
    lower(sources.family) !== lower(familyAddress) ||
    lower(sources.index) !== lower(indexAddress)
  )
    fail("Reader, family and lineage index do not match");
  let checkpointId: bigint;
  let checkpoint: ethers.Result;
  try {
    checkpointId = BigInt(await lineageIndex.currentCheckpointId(overrides));
    checkpoint = await lineageIndex.getCheckpoint(checkpointId, overrides);
  } catch (cause) {
    if (
      (isError(cause, "CALL_EXCEPTION") && (cause.data === null || cause.data === "0x")) ||
      (isError(cause, "BAD_DATA") && cause.value === "0x")
    ) {
      throw new InheritanceError(
        "lineageIncompatible",
        "The lineage index does not support paired checkpoints.",
      );
    }
    throw cause;
  }
  if (
    checkpointId < 0n ||
    (checkpointId === 0n && sizes.some((size) => size !== 0n)) ||
    field(checkpoint.endorsementRoot) !== roots[0] ||
    field(checkpoint.trustedRoot) !== roots[1] ||
    BigInt(checkpoint.createdAt) < 0n ||
    BigInt(checkpoint.createdAt) > BigInt(anchor.timestamp) ||
    BigInt(checkpoint.retiredAt) !== 0n
  ) {
    fail("Family eligibility checkpoint does not match the current tree roots");
  }
  const trees = roots.map((root, id) => new RequestedLineagePaths(root, sizes[id]));
  const versions = new Map<string, IndexedVersion[]>();
  const trustedEndorsers = new Map<string, Set<string>>();
  const endorsements: LineageSnapshot["endorsements"] = new Map();
  const identities = new Map<string, bigint>();
  const pageSize = 200;
  // The first Reader page carries the total. Reject partial or shifting windows
  // before using their rows, even when the RPC successfully decoded the response.
  type Page = { hasMore: boolean; nextOffset: bigint };
  const checkPage = (
    page: Page,
    rawTotal: bigint,
    length: number,
    offset: number,
    previous: number | undefined,
    label: string,
  ) => {
    const total = boundedInteger(rawTotal, Number.MAX_SAFE_INTEGER, label);
    const end = Math.min(offset + pageSize, total);
    if (
      (previous !== undefined && total !== previous) ||
      length !== end - offset ||
      page.nextOffset !== BigInt(end) ||
      page.hasMore !== (end < total)
    )
      fail(`Inconsistent ${label} page`);
    return total;
  };
  type VersionRef = { personHash: string; versionIndex: number };
  type FamilyRecord = {
    personHash: string;
    versionIndex: bigint;
    fatherHash: string;
    motherHash: string;
  };
  const records = new Map<string, { record: FamilyRecord; verified?: IndexedVersion }>();
  const cacheRecord = (personHash: string, versionIndex: number, record: FamilyRecord) => {
    if (lower(record.personHash) !== personHash || BigInt(record.versionIndex) !== BigInt(versionIndex))
      fail("Family version metadata is inconsistent");
    const key = `${personHash}:${versionIndex}`;
    const previous = records.get(key);
    if (!previous) {
      charge();
      records.set(key, { record });
    } else if (
      lower(record.fatherHash) !== lower(previous.record.fatherHash) ||
      lower(record.motherHash) !== lower(previous.record.motherHash)
    ) fail("Conflicting family version records");
  };
  const readRecords = async (refs: VersionRef[]) => {
    const missing = new Map<string, VersionRef>();
    for (const ref of refs) {
      const key = `${ref.personHash}:${ref.versionIndex}`;
      if (!records.has(key)) missing.set(key, ref);
    }
    if (!missing.size) return;
    if (missing.size > remaining) throw new LineageSnapshotLimitError();
    const batch = [...missing.values()];
    const rows = await reader.getVersionLinks(batch, overrides);
    if (rows.length !== batch.length) fail("Requested family versions are missing");
    batch.forEach(({ personHash, versionIndex }, i) => cacheRecord(personHash, versionIndex, rows[i]));
  };
  const identityOf = async (personHash: string) => {
    const key = lower(personHash);
    if (identities.has(key)) return identities.get(key)!;
    charge();
    const identity = field(await lineageIndex.identityCommitmentOf(key, overrides));
    if (identity !== 0n && lower(wrapIdentityCommitmentAsPersonHash(identity)) !== key)
      fail("Indexed identity does not match its person hash");
    identities.set(key, identity);
    return identity;
  };
  const readParentOpening = async (key: string, versionIndex: number) => {
    try {
      return await lineageIndex.versionParents(key, versionIndex, overrides);
    } catch (cause) {
      if (
        (isError(cause, "CALL_EXCEPTION") && (cause.data === null || cause.data === "0x")) ||
        (isError(cause, "BAD_DATA") && cause.value === "0x")
      ) {
        throw new InheritanceError(
          "lineageIncompatible",
          "The lineage index does not support current parent openings.",
        );
      }
      throw cause;
    }
  };
  const readVersion = async (personHash: string, versionIndex: number): Promise<IndexedVersion> => {
    const key = lower(personHash);
    const recordKey = `${key}:${versionIndex}`;
    boundedInteger(versionIndex, Number.MAX_SAFE_INTEGER, "version index", 1);
    if (!records.has(recordKey)) await readRecords([{ personHash: key, versionIndex }]);
    const entry = records.get(recordKey)!;
    if (entry.verified) return entry.verified;
    const { record } = entry;
    // The three independent lookups share the block tag and can use one RPC batch.
    const [identity, parentOpening, indexedDigest] = await Promise.all([
      identityOf(key),
      readParentOpening(key, versionIndex),
      lineageIndex.parentsDigestOf(key, versionIndex, overrides),
    ]);
    if (identity === 0n) fail("Family version metadata is inconsistent");
    const father = field(parentOpening.fatherIdentityCommitment);
    const mother = field(parentOpening.motherIdentityCommitment);
    const parentHash = (identity: bigint) =>
      identity === 0n
        ? `0x${"00".repeat(32)}`
        : lower(wrapIdentityCommitmentAsPersonHash(identity));
    if (
      parentHash(father) !== lower(record.fatherHash) ||
      parentHash(mother) !== lower(record.motherHash)
    )
      fail("Indexed parent openings do not match the family version");
    const identitySuiteId = boundedInteger(parentOpening.identitySuiteId, 0xffffffff, "identity suite", 1);
    const digest = computeLineageParentsDigest({
      fatherIdentityCommitment: father,
      motherIdentityCommitment: mother,
    });
    if (field(indexedDigest) !== digest)
      fail("Family parent metadata does not match its indexed digest");
    const version = {
      personHash: key,
      versionIndex,
      identityCommitment: identity,
      identitySuiteId,
      fatherIdentityCommitment: father,
      motherIdentityCommitment: mother,
    };
    const list = versions.get(key) ?? [];
    list.push(version);
    entry.verified = version;
    versions.set(key, list);
    return version;
  };
  const readPath = async (treeId: number, index: bigint, expectedLeaf?: bigint) => {
    if (index < 0n || index >= sizes[treeId]) fail("Lineage slot is outside its tree");
    const raw = await lineageIndex.getMerkleProof(treeId, index, overrides);
    if (!Array.isArray(raw.siblings) || raw.siblings.length > 64)
      fail("Lineage proof exceeds the supported path depth");
    const siblings = Array.from(raw.siblings as Iterable<bigint>, field);
    const path = {
      root: field(raw.proofRoot),
      leaf: field(raw.leaf),
      index: BigInt(raw.proofIndex),
      siblings,
    };
    if (path.root !== roots[treeId] || (expectedLeaf !== undefined && path.leaf !== expectedLeaf))
      fail("Lineage proof has the wrong root or leaf");
    let position = index,
      levelSize = sizes[treeId],
      compactIndex = 0n,
      depth = 0;
    while (levelSize > 1n) {
      if ((position & 1n) === 1n || position + 1n < levelSize) {
        if (position & 1n) compactIndex |= 1n << BigInt(depth);
        depth++;
      }
      position >>= 1n;
      levelSize = (levelSize + 1n) >> 1n;
    }
    if (
      BigInt(raw.proofDepth) !== BigInt(depth) ||
      siblings.length !== depth ||
      path.index !== compactIndex
    )
      fail("Lineage proof does not match its physical slot");
    buildLineageMerkleProofFromPath(path);
    trees[treeId].add(index, path);
    return path;
  };
  const readTrusted = async (rootIdentity: bigint, versionIndex: number) => {
    const personHash = lower(wrapIdentityCommitmentAsPersonHash(rootIdentity));
    const key = `${personHash}:${versionIndex}`;
    const cached = trustedEndorsers.get(key);
    if (cached) return cached;
    await readVersion(personHash, versionIndex);
    let count: number | undefined;
    const accounts = new Set<string>();
    for (let offset = 0; count === undefined || offset < count; offset += pageSize) {
      const page = await reader.listTrustedEndorsers(personHash, versionIndex, offset, pageSize, overrides);
      count = checkPage(page, page.totalCount, page.accounts.length, offset, count, "trusted endorser");
      if (offset === 0) charge(count);
      for (const address of page.accounts) {
        const account = lower(getAddress(address));
        if (BigInt(account) === 0n || accounts.has(account))
          fail("Trusted endorser list is inconsistent");
        const slot = await lineageIndex.trustedLeafIndex(
          personHash,
          versionIndex,
          account,
          overrides,
        );
        if (!slot.exists) fail("Trusted endorser is absent from its indexed tree");
        await readPath(
          1,
          BigInt(slot.leafIndex),
          computeLineageTrustedLeaf({
            rootIdentityCommitment: rootIdentity,
            rootVersionIndex: versionIndex,
            account,
          }),
        );
        accounts.add(account);
      }
    }
    trustedEndorsers.set(key, accounts);
    return accounts;
  };
  const endorsementCache = new Set<string>();
  const readEndorsement = async (heir: bigint, account: string) => {
    const personHash = lower(wrapIdentityCommitmentAsPersonHash(heir));
    const key = `${personHash}:${account}`;
    if (endorsementCache.has(key)) return;
    charge();
    let metadata: { familyVersion: bigint; indexedVersion: bigint; writtenAt: bigint };
    try {
      metadata = await reader.getLineageEndorsement(personHash, account, overrides);
    } catch (cause) {
      if (
        (isError(cause, "CALL_EXCEPTION") && (cause.data === null || cause.data === "0x")) ||
        (isError(cause, "BAD_DATA") && cause.value === "0x")
      ) {
        throw new InheritanceError(
          "lineageIncompatible",
          "The lineage index does not support current endorsement metadata and parent openings.",
        );
      }
      throw cause;
    }
    const versionIndex = boundedInteger(
      metadata.indexedVersion,
      Number.MAX_SAFE_INTEGER,
      "endorsed version",
    );
    if (BigInt(metadata.familyVersion) !== BigInt(versionIndex))
      fail("Family and index endorsement versions do not match");
    const timestamp = BigInt(metadata.writtenAt);
    if (timestamp < 0n || timestamp >= 1n << 64n || timestamp > BigInt(anchor.timestamp))
      fail("Invalid endorsement time");
    if (versionIndex === 0) {
      if (timestamp !== 0n) fail("Cancelled endorsement metadata was not cleared");
      endorsementCache.add(key);
      return;
    }
    const version = await readVersion(personHash, versionIndex);
    const slot = await lineageIndex.endorsementLeafIndex(personHash, account, overrides);
    if (!slot.exists) fail("Endorsed version has no indexed slot");
    const expected = computeLineageEndorsementLeaf({
      identityCommitment: heir,
      parentsDigest: computeLineageParentsDigest(version),
      versionIndex,
      endorser: account,
      writtenAt: timestamp,
    });
    await readPath(0, BigInt(slot.leafIndex), expected);
    const byEndorser = endorsements.get(personHash) ?? new Map();
    byEndorser.set(account, { versionIndex, timestamp });
    endorsements.set(personHash, byEndorser);
    endorsementCache.add(key);
  };
  const qualify = async (heirIdentity: bigint, rootIdentity: bigint, versionIndex: number) => {
    for (const account of await readTrusted(rootIdentity, versionIndex))
      await readEndorsement(heirIdentity, account);
  };
  const parents = [
    ...new Set((request.parentIdentityCommitments ?? []).map((value) => field(value))),
  ];
  const eligibility = request.eligibility ?? [];
  if (parents.length + eligibility.length > recordLimit) throw new LineageSnapshotLimitError();
  for (const parent of parents) {
    if (parent === 0n) fail("Parent identity must be nonzero");
    const personHash = lower(wrapIdentityCommitmentAsPersonHash(parent));
    let count: number | undefined;
    for (let offset = 0; count === undefined || offset < count; offset += pageSize) {
      const page = await reader.listVersionLinks(personHash, offset, pageSize, overrides);
      count = checkPage(page, page.totalVersions, page.links.length, offset, count, "version");
      if (offset === 0 && count > remaining) throw new LineageSnapshotLimitError();
      for (const [i, record] of page.links.entries()) {
        const versionIndex = offset + i + 1;
        cacheRecord(personHash, versionIndex, record);
        await readTrusted(parent, versionIndex);
      }
    }
    if (request.includeChildren === false || count === 0) continue;
    const childIdentities = new Set<bigint>();
    // A child's parent-version hint is optional and does not restrict the budget's
    // root version. Include the unspecified bucket and every known version bucket.
    for (let parentVersion = 0; parentVersion <= count; parentVersion++) {
      let children: number | undefined;
      for (let offset = 0; children === undefined || offset < children; offset += pageSize) {
        const page = await reader.listChildren(personHash, parentVersion, offset, pageSize, overrides);
        children = checkPage(page, page.totalCount, page.items.length, offset, children, "child");
        if (offset === 0) charge(children);
        const refs = page.items.map((child: { childHash: string; childVersionIndex: bigint }) => ({
          personHash: lower(child.childHash),
          versionIndex: boundedInteger(child.childVersionIndex, Number.MAX_SAFE_INTEGER, "child version", 1),
        }));
        await readRecords(refs);
        for (const ref of refs) {
          const childRecord = await readVersion(ref.personHash, ref.versionIndex);
          if (
            childRecord.fatherIdentityCommitment !== parent &&
            childRecord.motherIdentityCommitment !== parent
          )
            fail("Child listing does not refer to its requested parent");
          childIdentities.add(childRecord.identityCommitment);
        }
      }
    }
    for (const childIdentity of childIdentities) {
      for (let versionIndex = 1; versionIndex <= count; versionIndex++)
        await qualify(childIdentity, parent, versionIndex);
    }
  }
  for (const item of eligibility) {
    const heir = field(item.heirIdentityCommitment),
      root = field(item.rootIdentityCommitment);
    if (heir === 0n || root === 0n) fail("Qualification identities must be nonzero");
    await qualify(
      heir,
      root,
      boundedInteger(item.rootVersionIndex, Number.MAX_SAFE_INTEGER, "root version", 1),
    );
  }
  for (const list of versions.values()) list.sort((left, right) => left.versionIndex - right.versionIndex);
  const finalAnchor = await provider.getBlock(blockNumber);
  if (finalAnchor?.hash !== anchor.hash) fail("Lineage snapshot block was reorganized");
  if (
    readerProvider !== provider &&
    (await readerProvider.getBlock(blockNumber))?.hash !== anchor.hash
  )
    fail("Reader does not share the lineage block anchor");
  return {
    blockNumber,
    blockHash: anchor.hash!,
    timestamp: BigInt(anchor.timestamp),
    checkpointId,
    checkpointCreatedAt: BigInt(checkpoint.createdAt),
    versions,
    trustedEndorsers,
    endorsementTree: trees[0],
    trustedTree: trees[1],
    endorsements,
  };
}
