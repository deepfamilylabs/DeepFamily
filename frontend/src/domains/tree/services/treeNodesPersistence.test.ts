import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NodeData } from "../../../shared/model";
import {
  captureTreeNodesPersistenceRevision,
  deleteTreeNodesSnapshot,
  readTreeNodesSnapshot,
  writeTreeNodesSnapshot,
} from "./treeNodesPersistence";

const persistence = vi.hoisted(() => ({
  blobs: new Map<string, Record<string, NodeData>>(),
  readBlob: vi.fn(),
  writeBlob: vi.fn(),
  deleteBlob: vi.fn(),
}));

vi.mock("../../../shared/cache/persistence", () => ({
  readBlob: (...args: unknown[]) => persistence.readBlob(...args),
  writeBlob: (...args: unknown[]) => persistence.writeBlob(...args),
  deleteBlob: (...args: unknown[]) => persistence.deleteBlob(...args),
}));

describe("tree metadata persistence lifetime", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    persistence.blobs.clear();
    persistence.readBlob.mockImplementation(
      async (key: string) => persistence.blobs.get(key) ?? null,
    );
    persistence.writeBlob.mockImplementation(
      async (key: string, nodes: Record<string, NodeData>) => {
        persistence.blobs.set(key, structuredClone(nodes));
      },
    );
    persistence.deleteBlob.mockImplementation(async (key: string) => {
      persistence.blobs.delete(key);
    });
  });


  const version = { id: "0x123-v-1", personHash: "0x123", versionIndex: 1 };
  const snapshot = { [version.id]: version };

  it("round-trips a public relationship snapshot", async () => {
    await writeTreeNodesSnapshot("relationship", snapshot);
    expect(await readTreeNodesSnapshot("relationship")).toEqual(snapshot);
  });

  it("rejects a queued snapshot captured before a cache clear", async () => {
    const key = "past-cache";
    await writeTreeNodesSnapshot(key, snapshot);
    const revision = captureTreeNodesPersistenceRevision(key);
    const clearing = deleteTreeNodesSnapshot(key);
    await writeTreeNodesSnapshot(key, snapshot, revision);
    await clearing;
    expect(await readTreeNodesSnapshot(key)).toBeNull();
    await writeTreeNodesSnapshot(key, snapshot);
    expect(await readTreeNodesSnapshot(key)).toEqual(snapshot);
  });
});
