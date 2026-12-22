import { describe, expect, it } from "vitest";
import { mergeReadNode, resolveSelectedNodeData } from "./nodeDetailSync";

describe("nodeDetailSync", () => {
  it("resolves selected node data by person/version key", () => {
    const nodesData = {
      "0xabc-v-2": {
        personHash: "0xabc",
        versionIndex: 2,
        id: "0xabc-v-2",
        fullName: "Alice",
      },
    };

    expect(
      resolveSelectedNodeData(nodesData, {
        personHash: "0xabc",
        versionIndex: 2,
      })?.fullName,
    ).toBe("Alice");
    expect(resolveSelectedNodeData(nodesData, null)).toBeNull();
  });

  it("rejects a late detail including its owner and story when the tree already refreshed", () => {
    const current = {id: "h-v-1", personHash: "h", versionIndex: 1, tokenId: "9", versionDetailsFetchedAt: 21};
    const nodes = {[current.id]: current};
    expect(mergeReadNode(nodes, {...current, tokenId: "7", owner: "old", versionDetailsFetchedAt: 20})).toBe(nodes);
    expect(mergeReadNode(nodes, {...current, owner: "new", versionDetailsFetchedAt: 22})[current.id].owner).toBe("new");
  });

  it("keeps verified profile, owner and story on partial failures for the same token", () => {
    const current = {
      id: "h-v-1",
      personHash: "h",
      versionIndex: 1,
      tokenId: "9",
      latestTokenId: "9",
      fullName: "Ada",
      disclosureMask: 1,
      owner: "0xowner",
      storyMetadata: { totalRecords: 0, totalPayloadLength: 0, isSealed: false, lastUpdateTime: 1, recordsHead: "" },
      storyRecords: [],
      versionDetailsFetchedAt: 1,
    };
    const nodes = { [current.id]: current };
    const profileFailure = mergeReadNode(nodes, {
      ...current,
      fullName: undefined,
      disclosureMask: undefined,
      owner: undefined,
      storyMetadata: undefined,
      storyRecords: undefined,
      profileUnavailable: true,
      versionDetailsFetchedAt: 2,
    });
    expect(profileFailure[current.id]).toMatchObject({
      fullName: "Ada",
      disclosureMask: 1,
      owner: "0xowner",
      storyMetadata: current.storyMetadata,
      profileUnavailable: true,
    });
    expect(
      mergeReadNode(profileFailure, { ...current, versionDetailsFetchedAt: 3 })[current.id]
        .profileUnavailable,
    ).toBeUndefined();

    const storyFailure = mergeReadNode(nodes, {
      ...current,
      owner: undefined,
      storyMetadata: undefined,
      storyRecords: undefined,
      versionDetailsFetchedAt: 2,
    });
    expect(storyFailure[current.id]).toMatchObject({
      owner: "0xowner",
      storyMetadata: current.storyMetadata,
      storyRecords: current.storyRecords,
    });

    const tokenChanged = mergeReadNode(nodes, {
      ...current,
      tokenId: "10",
      latestTokenId: "10",
      fullName: undefined,
      storyMetadata: undefined,
      storyRecords: undefined,
      versionDetailsFetchedAt: 2,
    });
    expect(tokenChanged[current.id].fullName).toBeUndefined();
    expect(tokenChanged[current.id].storyMetadata).toBeUndefined();
  });
});
