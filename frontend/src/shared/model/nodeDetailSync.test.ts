import { describe, expect, it } from "vitest";
import type { StoryDataResult } from "./storyData";
import {
  applyNodeDetailNftDetails,
  applyNodeDetailVersionDetails,
  resolveNodeDetailTokenId,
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

  it("prefers fetched token id and filters zero token ids", () => {
    expect(resolveNodeDetailTokenId("42", "7")).toBe("42");
    expect(resolveNodeDetailTokenId(undefined, "7")).toBe("7");
    expect(resolveNodeDetailTokenId("0", "7")).toBeNull();
    expect(resolveNodeDetailTokenId(undefined, undefined)).toBeNull();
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
        latestTokenId: "42", pinnedTokenId: "0", displayTokenId: "42",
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
        nftTokenURI: "ipfs://token",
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
      nftTokenURI: "ipfs://token",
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
