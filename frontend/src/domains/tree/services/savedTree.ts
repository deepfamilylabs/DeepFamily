import { deleteBlob, readBlob, writeBlob } from "../../../shared/cache/persistence";
import type { NodeData, NodeId } from "../../../shared/model";
import type { TreeProgress } from "../context/types";
import type { EdgeStoreStrict, EdgeStoreUnion } from "../model/treeStore";

/** One complete tree, kept so that the next visit has something to show at once. */
export interface SavedTree {
  /** The root and options it was read with. It says nothing about any others. */
  key: string;
  nodesData: Record<string, NodeData>;
  edgesStrict: EdgeStoreStrict;
  edgesUnion: EdgeStoreUnion;
  reachableNodeIds: NodeId[];
  trustedFilterActive: boolean;
  spouseVersions: Map<string, number>;
  progress?: TreeProgress;
}

const queueTails = new Map<string, Promise<void>>();
const revisions = new Map<string, number>();
const failClosedReads = new Set<string>();

const blobKey = (storageNS: string) => `${storageNS}::tree`;

function enqueue<T>(storageNS: string, operation: () => Promise<T>): Promise<T> {
  const previous = queueTails.get(storageNS) ?? Promise.resolve();
  const task = previous.then(operation);
  const tail = task.then(
    () => undefined,
    () => undefined,
  );
  queueTails.set(storageNS, tail);
  void tail.then(() => {
    if (queueTails.get(storageNS) === tail) queueTails.delete(storageNS);
  });
  return task;
}

/** Capture this when scheduling a delayed write so a later clear can invalidate it. */
export function savedTreeRevision(storageNS: string): number {
  return revisions.get(storageNS) ?? 0;
}

/** Reads wait for every earlier mutation. A clear also hides a tree that is still being read. */
export function readSavedTree(storageNS: string): Promise<SavedTree | null> {
  return enqueue(storageNS, async () => {
    const tree = await readBlob<SavedTree>(blobKey(storageNS));
    return failClosedReads.has(storageNS) ? null : tree;
  });
}

/**
 * `expectedRevision` is required for delayed writers: a clear advances the revision
 * synchronously, so an old timer cannot restore the cleared tree.
 */
export function writeSavedTree(
  storageNS: string,
  tree: SavedTree,
  expectedRevision: number = savedTreeRevision(storageNS),
): Promise<void> {
  return enqueue(storageNS, async () => {
    if (expectedRevision !== savedTreeRevision(storageNS)) return;
    await writeBlob(blobKey(storageNS), tree);
    if (expectedRevision === savedTreeRevision(storageNS)) failClosedReads.delete(storageNS);
  });
}

/** Deletes the tree and invalidates writes that are already scheduled. */
export function deleteSavedTree(storageNS: string): Promise<void> {
  const deleteRevision = savedTreeRevision(storageNS) + 1;
  revisions.set(storageNS, deleteRevision);
  failClosedReads.add(storageNS);
  return enqueue(storageNS, async () => {
    try {
      await deleteBlob(blobKey(storageNS));
      if (deleteRevision === savedTreeRevision(storageNS)) failClosedReads.delete(storageNS);
    } catch {
      // Keep the in-page empty tombstone if durable deletion failed.
    }
  });
}
