import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteSavedTree,
  readSavedTree,
  savedTreeRevision,
  writeSavedTree,
  type SavedTree,
} from "./savedTree";

const persistence = vi.hoisted(() => ({
  blobs: new Map<string, unknown>(),
  readBlob: vi.fn(),
  writeBlob: vi.fn(),
  deleteBlob: vi.fn(),
}));

vi.mock("../../../shared/cache/persistence", () => ({
  readBlob: (...args: unknown[]) => persistence.readBlob(...args),
  writeBlob: (...args: unknown[]) => persistence.writeBlob(...args),
  deleteBlob: (...args: unknown[]) => persistence.deleteBlob(...args),
}));

const version = { id: "0x123-v-1", personHash: "0x123", versionIndex: 1 };
const tree: SavedTree = {
  key: "0x123-v-1-strict-no0-all-bfs",
  nodesData: { [version.id]: version },
  edgesStrict: {},
  edgesUnion: {},
  reachableNodeIds: [version.id],
  trustedFilterActive: false,
  spouseVersions: new Map([["0x456", 2]]),
  progress: { created: 1, visited: 1, depth: 1 },
};

describe("saved tree lifetime", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    persistence.blobs.clear();
    persistence.readBlob.mockImplementation(
      async (key: string) => persistence.blobs.get(key) ?? null,
    );
    persistence.writeBlob.mockImplementation(async (key: string, value: unknown) => {
      persistence.blobs.set(key, structuredClone(value));
    });
    persistence.deleteBlob.mockImplementation(async (key: string) => {
      persistence.blobs.delete(key);
    });
  });

  it("round-trips one whole tree per scope", async () => {
    await writeSavedTree("scope", tree);
    expect(await readSavedTree("scope")).toEqual(tree);
    expect(await readSavedTree("another scope")).toBeNull();
  });

  it("rejects a queued write captured before a clear", async () => {
    await writeSavedTree("cleared", tree);
    const revision = savedTreeRevision("cleared");
    const clearing = deleteSavedTree("cleared");
    await writeSavedTree("cleared", tree, revision);
    await clearing;
    expect(await readSavedTree("cleared")).toBeNull();
    await writeSavedTree("cleared", tree);
    expect(await readSavedTree("cleared")).toEqual(tree);
  });

  it("hides a tree that is cleared while it is being read", async () => {
    await writeSavedTree("reading", tree);
    let finish!: (value: unknown) => void;
    persistence.readBlob.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const reading = readSavedTree("reading");
    await vi.waitFor(() => expect(persistence.readBlob).toHaveBeenCalledOnce());
    const clearing = deleteSavedTree("reading");
    finish(tree);
    expect(await reading).toBeNull();
    await clearing;
  });

  it("keeps a cleared tree hidden when its deletion fails, until another one is saved", async () => {
    await writeSavedTree("undeletable", tree);
    persistence.deleteBlob.mockRejectedValueOnce(new Error("disk"));
    await deleteSavedTree("undeletable");
    expect(await readSavedTree("undeletable")).toBeNull();
    await writeSavedTree("undeletable", { ...tree, key: "next" });
    expect((await readSavedTree("undeletable"))?.key).toBe("next");
  });
});
