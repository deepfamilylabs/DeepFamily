import { describe, expect, it, vi } from "vitest";
import { createTreeNodeDataAccess } from "./treeNodeDataAccess";
import { buildStoryDataResult, type NodeData } from "../../../shared/model";

describe("treeNodeDataAccess", () => {
  it("reads an older token and its Story without replacing the version's latest submission", async () => {
    const id = "0xabc-v-1";
    const emptyStory = {
      totalRecords: 0,
      totalPayloadLength: 0,
      recordsHead: "",
      lastUpdateTime: 0,
      isSealed: false,
    };
    const latest: NodeData = {
      id,
      personHash: "0xabc",
      versionIndex: 1,
      tokenId: "8",
      fullName: "Latest submission",
      storyMetadata: { ...emptyStory, totalRecords: 1 },
      storyRecords: [
        {
          recordIndex: 0,
          payloadHash: "0xabc",
          title: "Latest Story",
          content: "New submission",
          timestamp: 1,
          author: "0xowner",
          recordType: 1,
          attachmentURI: "",
        },
      ],
    };
    let nodesData: Record<string, NodeData> = { [id]: latest };
    const api = {
      getNFTDetails: vi.fn(async () => ({
        personHash: "0xabc",
        versionIndex: 1,
        version: {},
        core: { fullName: "Older submission" },
      })),
      getCompleteStory: vi.fn(async () => buildStoryDataResult([], emptyStory, Date.now())),
    };
    const access = createTreeNodeDataAccess({
      api,
      contract: {},
      contractAddress: "0xcontract",
      provider: {},
      nodesDataRef: {
        get current() {
          return nodesData;
        },
      },
      setNodesData: (update) => {
        nodesData = update(nodesData);
      },
      storageNS: "older-token",
      nftDetailsTtlMs: 60_000,
      storyTtlMs: 60_000,
      storyPageLimit: 10,
    });

    await expect(access.getNodeByTokenId("7")).resolves.toMatchObject({
      tokenId: "7",
      fullName: "Older submission",
    });
    await expect(access.getStoryData("7", { nodeIdHint: id })).resolves.toMatchObject({
      records: [],
      metadata: emptyStory,
    });

    expect(api.getCompleteStory).toHaveBeenCalledWith("7", 10);
    expect(nodesData[id]).toBe(latest);
  });

  it("rechecks ownerOf on the NFT contract even if the graph contains a previous owner", async () => {
    let nodesData: Record<string, NodeData> = {
      "0xabc-v-1": {
        id: "0xabc-v-1",
        personHash: "0xabc",
        versionIndex: 1,
        tokenId: "7",
        owner: "0xprevious",
      },
    };
    const setNodesData = vi.fn(
      (updater: (prev: Record<string, NodeData>) => Record<string, NodeData>) => {
        nodesData = updater(nodesData);
      },
    );
    const readerContract = {
      ownerOf: vi.fn(async () => "0xreader"),
    };
    const nftContract = {
      ownerOf: vi.fn(async () => "0xowner"),
    };

    const access = createTreeNodeDataAccess({
      api: null,
      contract: readerContract,
      nftContract,
      contractAddress: "0xcontract",
      provider: {},
      nodesDataRef: {
        get current() {
          return nodesData;
        },
      },
      setNodesData,
      storageNS: "test",
      nftDetailsTtlMs: 60_000,
      storyTtlMs: 60_000,
      storyPageLimit: 10,
    });

    await expect(access.getOwnerOf("7")).resolves.toBe("0xowner");

    expect(nftContract.ownerOf).toHaveBeenCalledWith("7");
    expect(readerContract.ownerOf).not.toHaveBeenCalled();
    expect(nodesData["0xabc-v-1"]?.owner).toBe("0xowner");
  });
});
