import { parseNodeId, type NodeData, type NodeId } from "../../../shared/model";

/** Names the root and the options that decide what one tree contains. */
export function buildTreeKey(options: {
  rootId: string;
  childrenMode: string;
  strictIncludeUnversionedChildren: boolean;
  trustedSourceFilterEnabled: boolean;
  traversal: string;
}): string {
  return `${options.rootId}-${options.childrenMode}-${options.strictIncludeUnversionedChildren ? "v0" : "no0"}-${options.trustedSourceFilterEnabled ? "trusted" : "all"}-${options.traversal}`;
}

export function mergeChildNodeIds(baseChildIds: NodeId[], extraChildIds: NodeId[]): NodeId[] {
  if (extraChildIds.length === 0) return baseChildIds;
  const merged = new Set(baseChildIds);
  for (const id of extraChildIds) merged.add(id);
  const out = Array.from(merged);
  out.sort((a, b) => a.localeCompare(b));
  return out;
}

export function bufferMissingNode(
  nodeUpserts: Record<string, NodeData>,
  existingNodes: Record<string, NodeData>,
  nodeId: NodeId,
): void {
  if (existingNodes[nodeId] || nodeUpserts[nodeId]) return;
  const parsed = parseNodeId(nodeId);
  nodeUpserts[nodeId] = {
    personHash: parsed.personHash,
    versionIndex: Number(parsed.versionIndex),
    id: nodeId,
  };
}

export function pushTraversalChildren(
  frontier: Array<{ id: NodeId; depth: number }>,
  childIds: NodeId[],
  depth: number,
): void {
  for (const id of childIds) frontier.push({ id, depth });
}

export function shouldFlushTraversalWork(
  now: number,
  lastAt: number,
  visitedSize: number,
  options: { intervalMs: number; batchSize: number },
): boolean {
  return now - lastAt > options.intervalMs || visitedSize % options.batchSize === 0;
}

export function createTreeProgress(visitedSize: number, depth: number) {
  return { created: visitedSize, visited: visitedSize, depth };
}

export function snapshotAndClearUpserts<T extends Record<string, any>>(upserts: T): T | null {
  const keys = Object.keys(upserts);
  if (keys.length === 0) return null;
  const snapshot = { ...upserts };
  for (const key of keys) delete upserts[key];
  return snapshot;
}

export function mergeEdgeUpserts<T extends Record<string, any>>(target: T, source: T): void {
  Object.assign(target, source);
}
