import { describe, expect, it } from "vitest";
import { ethers } from "ethers";
import { buildStoryDataResult, buildStorySnapshot } from "./storyData";
import { computeStoryRecordsHead } from "./story";

describe("storyData buildStorySnapshot", () => {
  it("computes full story and integrity for complete record sets", () => {
    const records = [
      {
        title: "",
        recordIndex: 1,
        recordHash: ethers.id("verified record"),
        payloadHash: "0x0000000000000000000000000000000000000000000000000000000000000002",
        content: "world",
        timestamp: 2,
        author: ethers.ZeroAddress,
        recordType: 0,
        attachmentURI: "",
      },
      {
        title: "",
        recordIndex: 0,
        recordHash: ethers.id("verified record"),
        payloadHash: "0x0000000000000000000000000000000000000000000000000000000000000001",
        content: "hello ",
        timestamp: 1,
        author: ethers.ZeroAddress,
        recordType: 0,
        attachmentURI: "",
      },
    ];
    const snapshot = buildStorySnapshot(records, {
      totalRecords: 2,
      totalPayloadLength: 11,
      isSealed: true,
      lastUpdateTime: 0,
      recordsHead: computeStoryRecordsHead(records),
    });

    expect(snapshot.fullStory).toBe("hello world");
    expect(snapshot.integrity.missing).toEqual([]);
    expect(snapshot.integrity.lengthMatch).toBe(true);
    expect(snapshot.integrity.hashMatch).toBe(true);
  });

  it("reports missing indices when record data is incomplete", () => {
    const snapshot = buildStorySnapshot(
      [
        {
          title: "",
          recordIndex: 1,
          recordHash: ethers.id("verified record"),
          payloadHash: "0x0000000000000000000000000000000000000000000000000000000000000002",
          content: "world",
          timestamp: 2,
          author: ethers.ZeroAddress,
          recordType: 0,
          attachmentURI: "",
        },
      ],
      {
        totalRecords: 3,
        totalPayloadLength: 5,
        isSealed: false,
        lastUpdateTime: 0,
        recordsHead: ethers.ZeroHash,
      },
    );

    expect(snapshot.records).toHaveLength(1);
    expect(snapshot.integrity.missing).toEqual([0, 2]);
    expect(snapshot.integrity.hashMatch).toBeNull();
  });

  it("builds a story data result", () => {
    const storyData = buildStoryDataResult(
      [
        {
          title: "",
          recordIndex: 0,
          recordHash: ethers.id("verified record"),
          payloadHash: "0x1",
          content: "Hello",
          timestamp: 1,
          author: ethers.ZeroAddress,
          recordType: 0,
          attachmentURI: "",
        },
      ],
      {
        totalRecords: 1,
        totalPayloadLength: 5,
        isSealed: false,
        lastUpdateTime: 1,
        recordsHead: "",
      },
      123,
    );

    expect(storyData.metadata.totalRecords).toBe(1);
    expect(storyData.fetchedAt).toBe(123);
    expect(storyData.records[0].content).toBe("Hello");
    expect(storyData.fullStory).toBe("Hello");
  });
});
