import { describe, expect, it } from "vitest";
import type { StoryDataResult } from "./storyData";
import {
  applyNodeDetailNftDetails,
  applyNodeDetailVersionDetails,
  mergeReadNode,
  resolveSelectedNodeData,
} from "./nodeDetailSync";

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

  it("applies version details into node state", () => {
    const out = applyNodeDetailVersionDetails({
      nodesData: {
        "0xabc-v-2": {
          personHash: "0xabc",
          versionIndex: 2,
          id: "0xabc-v-2",
        },
      },
      selected: { personHash: "0xabc", versionIndex: 2 },
      parsed: {
        version: {
          fatherHash: "0xfather",
          motherHash: "0xmother",
          fatherVersionIndex: "1",
          motherVersionIndex: "1",
          addedBy: "0xadder",
          timestamp: 123,
        },
        endorsementCount: 8,
        latestTokenId: "42", pinnedTokenId: "0", isPinned: false, isMinted: true, displayTokenId: "42",
      },
      fetchedAt: 999,
    });

    expect(out["0xabc-v-2"]).toMatchObject({
      tokenId: "42",
      endorsementCount: 8,
      fatherHash: "0xfather",
      motherHash: "0xmother",
      versionDetailsFetchedAt: 999,
    });
    expect(out["0xabc-v-2"]).not.toHaveProperty("tag");
  });

  it("applies nft and story details onto an existing node", () => {
    const storyData: StoryDataResult = {
      records: [
        {
          title: "",
          recordIndex: 0,
          payloadHash: "0x1",
          content: "hello",
          timestamp: 1,
          author: "0x00000000000000000000000000000000000000aa",
          recordType: 0,
          attachmentURI: "",
        },
      ],
      fullStory: "hello",
      integrity: {
        missing: [],
        lengthMatch: true,
        hashMatch: true,
        computedLength: 5,
        computedHash: "0xstory",
      },
      metadata: {
        totalRecords: 1,
        totalPayloadLength: 5,
        isSealed: true,
        lastUpdateTime: 55,
        recordsHead: "0xstory",
      },
      loading: false,
      fetchedAt: 777,
    };

    const out = applyNodeDetailNftDetails({
      nodesData: {
        "0xabc-v-2": {
          personHash: "0xabc",
          versionIndex: 2,
          id: "0xabc-v-2",
          tokenId: "42",
        },
      },
      selected: { personHash: "0xabc", versionIndex: 2 },
      tokenId: "42",
      nftDetails: {
        personHash: "0xabc",
        versionIndex: 2,
        version: {
          fatherHash: "0xfather",
        },
        core: {
          fullName: "Alice",
          gender: 2,
          birthPlace: "HK",
        },
        endorsementCount: 9,
      },
      storyData,
    });

    expect(out["0xabc-v-2"]).toMatchObject({
      tokenId: "42",
      fullName: "Alice",
      gender: 2,
      birthPlace: "HK",
      fatherHash: "0xfather",
      endorsementCount: 9,
      storyFetchedAt: 777,
    });
    expect(out["0xabc-v-2"]?.storyMetadata).toEqual(storyData.metadata);
    expect(out["0xabc-v-2"]?.storyRecords).toEqual(storyData.records);
  });

  it("does not create a node when nft details arrive before version bootstrap", () => {
    const out = applyNodeDetailNftDetails({
      nodesData: {},
      selected: { personHash: "0xabc", versionIndex: 2 },
      tokenId: "42",
      nftDetails: {
        personHash: "0xabc",
        versionIndex: 2,
        version: {},
        core: { fullName: "Alice" },
      },
      storyData: null,
    });

    expect(out).toEqual({});
  });
});
