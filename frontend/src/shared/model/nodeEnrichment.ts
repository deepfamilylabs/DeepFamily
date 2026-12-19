import { makeNodeId, type NodeData, type StoryMetadata } from "./graph";
import type { CoreInfoFields, ParsedNftDetails, ParsedVersionDetails } from "./personDetailParsers";

export interface NodePair {
  h: string;
  v: number;
}

export interface NodeEnrichmentContext {
  id: string;
  current?: NodeData;
}

export interface NodeEnrichmentPatch {
  id: string;
  patch: Partial<NodeData>;
  forTokenId?: string;
}

const clearedNftDetails: Partial<NodeData> = {
  owner: undefined,
  nickname: undefined,
  hasAvatar: undefined,
  disclosureMask: undefined,
  fullName: undefined,
  gender: undefined,
  birthYear: undefined,
  birthMonth: undefined,
  birthDay: undefined,
  birthPlace: undefined,
  isBirthBC: undefined,
  deathYear: undefined,
  deathMonth: undefined,
  deathDay: undefined,
  deathPlace: undefined,
  isDeathBC: undefined,
  nftPublicStory: undefined,
  nftPublicStoryTitle: undefined,
  storyMetadata: undefined,
  storyRecords: undefined,
  storyFetchedAt: undefined,
};

export interface NodeEnrichmentBatchResult {
  patches: NodeEnrichmentPatch[];
  nftErrors: Array<{ id: string; error: unknown }>;
}

export interface NodeEnrichmentSlicePlan {
  targets: NodePair[];
  backfills: Record<string, NodeData>;
}

export interface NodeEnrichmentApi {
  readNodes: (
    targets: NodePair[],
    needsProfile: (target: NodePair, id: string) => boolean,
    cursor?: import("../clients/readSnapshot").ReadCursor,
  ) => Promise<Array<{
    version?: ParsedVersionDetails;
    core?: CoreInfoFields;
    error?: unknown;
  }>>;
}

export async function fetchNodeEnrichmentBatch(options: {
  targets: NodePair[];
  api: NodeEnrichmentApi;
  cursor?: import("../clients/readSnapshot").ReadCursor;
  getCurrentNode: (id: string) => NodeData | undefined;
}): Promise<NodeEnrichmentBatchResult> {
  const requestedAt = Date.now();
  const results = await options.api.readNodes(options.targets, ({ h, v }, tokenId) => {
    const node = options.getCurrentNode(makeNodeId(h, v));
    return node?.tokenId !== tokenId || node.disclosureMask === undefined || node.hasAvatar === undefined;
  }, options.cursor);
  const patches: NodeEnrichmentPatch[] = [];
  const nftErrors: Array<{ id: string; error: unknown }> = [];
  results.forEach(({ version, core, error }, i) => {
    const original = options.targets[i];
    const id = makeNodeId(original.h, original.v);
    if (error) nftErrors.push({ id, error });
    if (!version) return;
    const current = options.getCurrentNode(id);
    const patch = buildVersionDetailsPatch({
      id, original, parsed: version, current,
      versionDetailsFetchedAt: requestedAt,
    });
    patch.profileUnavailable = !!error;
    patches.push({ id, patch });
    if (core) {
      patches.push({
        id,
        forTokenId: version.displayTokenId,
        patch: core,
      });
    }
  });
  return { patches, nftErrors };
}

export function hasVersionDetailFields(node?: NodeData): boolean {
  return !!node && node.endorsementCount !== undefined && node.tokenId !== undefined;
}

export function isVersionDetailsFresh(node: NodeData | undefined, ttlMs: number): boolean {
  if (node?.profileUnavailable || !hasVersionDetailFields(node)) return false;
  // Older persisted profiles did not record whether the token has a portrait.
  if (node?.disclosureMask !== undefined && node.hasAvatar === undefined) return false;
  if (!node?.versionDetailsFetchedAt || !Number.isFinite(node.versionDetailsFetchedAt)) return false;
  if (ttlMs <= 0) return true;
  return Date.now() - Number(node?.versionDetailsFetchedAt) <= ttlMs;
}

export function planNodeEnrichmentSlice(options: {
  slice: NodePair[];
  snapshot: Record<string, NodeData> | null;
  currentNodes: Record<string, NodeData>;
  versionDetailsTtlMs: number;
}): NodeEnrichmentSlicePlan {
  const backfills: Record<string, NodeData> = {};
  const targets = options.slice.filter((pair) => {
    const id = makeNodeId(pair.h, pair.v);
    const fromMem = options.currentNodes[id];
    // A receipt explicitly invalidated this version after the persisted snapshot was taken.
    if (fromMem?.profileUnavailable || fromMem?.versionDetailsFetchedAt === 0) return true;
    const fromSnap = options.snapshot ? options.snapshot[id] : undefined;
    if (hasVersionDetailFields(fromMem) || hasVersionDetailFields(fromSnap)) {
      if (!hasVersionDetailFields(fromMem) && fromSnap) {
        backfills[id] = fromSnap;
      }
    }
    return (
      !isVersionDetailsFresh(fromMem, options.versionDetailsTtlMs) &&
      !isVersionDetailsFresh(fromSnap, options.versionDetailsTtlMs)
    );
  });

  return { targets, backfills };
}

export function applyNodeDataBackfills(
  nodesData: Record<string, NodeData>,
  backfills: Record<string, NodeData>,
): Record<string, NodeData> {
  if (Object.keys(backfills).length === 0) return nodesData;
  let changed = false;
  const next = { ...nodesData };
  for (const [id, node] of Object.entries(backfills)) {
    const current = next[id];
    if (!hasVersionDetailFields(current)) {
      // JSON snapshots omit undefined fields. A hidden field on the new token
      // must not inherit a value from a previously displayed token.
      const tokenChanged = node.tokenId !== undefined && current?.tokenId !== node.tokenId;
      next[id] = current
        ? { ...current, ...(tokenChanged ? clearedNftDetails : {}), ...node, id: current.id }
        : node;
      changed = true;
    }
  }
  return changed ? next : nodesData;
}

export function applyNodeEnrichmentPatches(
  nodesData: Record<string, NodeData>,
  patches: NodeEnrichmentPatch[],
): Record<string, NodeData> {
  let next = nodesData;
  for (const { id, patch, forTokenId } of patches) {
    const current = next[id];
    if (forTokenId !== undefined && current?.tokenId !== forTokenId) continue;
    if (
      patch.versionDetailsFetchedAt !== undefined &&
      patch.versionDetailsFetchedAt < (current?.versionDetailsFetchedAt ?? 0)
    ) continue;
    const tokenChanged = patch.tokenId !== undefined && current?.tokenId !== patch.tokenId;
    if (next === nodesData) next = { ...nodesData };
    next[id] = { ...current, ...(tokenChanged ? clearedNftDetails : {}), ...patch };
  }
  return next;
}

export function buildVersionDetailsPatch(options: {
  id: string;
  original: NodePair;
  parsed: ParsedVersionDetails;
  current?: NodeData;
  versionDetailsFetchedAt: number;
}): Partial<NodeData> {
  const versionFields = options.parsed.version;
  return {
    personHash: options.current?.personHash ?? options.original.h,
    versionIndex: options.current?.versionIndex ?? options.original.v,
    id: options.id,
    endorsementCount: options.parsed.endorsementCount,
    tokenId: options.parsed.displayTokenId,
    latestTokenId: options.parsed.latestTokenId,
    pinnedTokenId: options.parsed.pinnedTokenId,
    fatherHash: versionFields.fatherHash,
    motherHash: versionFields.motherHash,
    fatherVersionIndex: versionFields.fatherVersionIndex,
    motherVersionIndex: versionFields.motherVersionIndex,
    addedBy: versionFields.addedBy,
    timestamp: versionFields.timestamp,
    versionDetailsFetchedAt: options.versionDetailsFetchedAt,
  };
}

export function buildNftDetailsPatch(options: {
  current?: NodeData;
  tokenId: string;
  nftRet: ParsedNftDetails;
  storyMetadata: StoryMetadata;
}): Partial<NodeData> {
  const versionFields = options.nftRet.version;
  const coreFields = options.nftRet.core;
  return {
    fatherHash: versionFields.fatherHash ?? options.current?.fatherHash,
    motherHash: versionFields.motherHash ?? options.current?.motherHash,
    fatherVersionIndex: versionFields.fatherVersionIndex ?? options.current?.fatherVersionIndex,
    motherVersionIndex: versionFields.motherVersionIndex ?? options.current?.motherVersionIndex,
    addedBy: versionFields.addedBy ?? options.current?.addedBy,
    timestamp: versionFields.timestamp ?? options.current?.timestamp,
    tokenId: options.tokenId,
    nickname: coreFields.nickname,
    hasAvatar: coreFields.hasAvatar,
    disclosureMask: coreFields.disclosureMask,
    fullName: coreFields.fullName,
    gender: coreFields.gender,
    birthYear: coreFields.birthYear,
    birthMonth: coreFields.birthMonth,
    birthDay: coreFields.birthDay,
    birthPlace: coreFields.birthPlace,
    isBirthBC: coreFields.isBirthBC,
    deathYear: coreFields.deathYear,
    deathMonth: coreFields.deathMonth,
    deathDay: coreFields.deathDay,
    deathPlace: coreFields.deathPlace,
    isDeathBC: coreFields.isDeathBC,
    nftPublicStory: coreFields.nftPublicStory,
    nftPublicStoryTitle: coreFields.nftPublicStoryTitle,
    storyMetadata: options.storyMetadata,
  };
}
