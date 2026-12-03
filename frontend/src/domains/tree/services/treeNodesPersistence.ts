import { deleteBlob, readBlob, writeBlob } from "../../../shared/cache/persistence";
import type { NodeData } from "../../../shared/model";

type TreeNodesSnapshot = Record<string, NodeData>;

const queueTails = new Map<string, Promise<void>>();
const revisions = new Map<string, number>();
const failClosedReads = new Set<string>();

function enqueue<T>(storageKey: string, operation: () => Promise<T>): Promise<T> {
  const previous = queueTails.get(storageKey) ?? Promise.resolve();
  const task = previous.then(operation);
  const tail = task.then(
    () => undefined,
    () => undefined,
  );
  queueTails.set(storageKey, tail);
  void tail.then(() => {
    if (queueTails.get(storageKey) === tail) queueTails.delete(storageKey);
  });
  return task;
}

function currentRevision(storageKey: string): number {
  return revisions.get(storageKey) ?? 0;
}

function advanceRevision(storageKey: string): number {
  const next = currentRevision(storageKey) + 1;
  revisions.set(storageKey, next);
  return next;
}

function invalidateTreeNodesPersistence(
  storageKey: string,
): number {
  const revision = advanceRevision(storageKey);
  failClosedReads.add(storageKey);
  return revision;
}

/** Capture this when scheduling a delayed write so a later clear can invalidate it. */
export function captureTreeNodesPersistenceRevision(storageKey: string): number {
  return currentRevision(storageKey);
}

/** Advances the full-cache fence when IndexedDB persistence is disabled or unavailable. */
export function invalidateAllTreeNodesWrites(storageKey: string): void {
  invalidateTreeNodesPersistence(storageKey);
}

/** Reads wait for every earlier same-scope mutation and honor any fail-closed tombstone. */
export function readTreeNodesSnapshot(storageKey: string): Promise<TreeNodesSnapshot | null> {
  return enqueue(storageKey, async () => {
    if (failClosedReads.has(storageKey)) return null;
    return readBlob<TreeNodesSnapshot>(storageKey);
  });
}

/**
 * Serializes a complete snapshot write. `expectedRevision` is required for delayed
 * writers: a clear advances the revision synchronously, so an old timer cannot restore
 * the cleared snapshot.
 */
export function writeTreeNodesSnapshot(
  storageKey: string,
  snapshot: TreeNodesSnapshot,
  expectedRevision: number = currentRevision(storageKey),
): Promise<void> {
  return enqueue(storageKey, async () => {
    if (expectedRevision !== currentRevision(storageKey)) return;
    await writeBlob(storageKey, snapshot);
    if (expectedRevision === currentRevision(storageKey)) failClosedReads.delete(storageKey);
  });
}

/** Serializes full-cache deletion and invalidates already scheduled snapshot writes. */
export function deleteTreeNodesSnapshot(storageKey: string): Promise<void> {
  const deleteRevision = invalidateTreeNodesPersistence(storageKey);
  return enqueue(storageKey, async () => {
    try {
      await deleteBlob(storageKey);
      if (deleteRevision === currentRevision(storageKey)) failClosedReads.delete(storageKey);
    } catch {
      // Keep the in-page empty tombstone if durable deletion failed.
    }
  });
}
