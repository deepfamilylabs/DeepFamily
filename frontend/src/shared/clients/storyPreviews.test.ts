import { concat, id, keccak256, ZeroAddress, ZeroHash } from "ethers";
import {
  encodeStoryRecord,
  STORY_BIOGRAPHY_SCHEMA_ID,
  STORY_ENVELOPE_SCHEMA_ID,
} from "@deepfamily/protocol-core";
import { describe, expect, it, vi } from "vitest";
import { QueryCache } from "../cache/QueryCache";
import { hasDetailedStory } from "../model/graph";
import { createPersonReadGateway } from "./personReadGateway";

const payload = encodeStoryRecord({
  title: "Memoir",
  content: "Cedar",
  recordType: 0,
  attachmentURI: "",
});
const pointer = "0x0000000000000000000000000000000000000001";
const initial = {
  schemaId: STORY_BIOGRAPHY_SCHEMA_ID,
  blob: {
    pointer,
    payloadHash: keccak256(payload),
    payloadLength: payload.length,
    segmentCount: 1,
  },
  author: ZeroAddress,
  timestamp: 123n,
};
function state(totalRecords: number) {
  return {
    totalRecords,
    recordsHead: id("head"),
    totalPayloadLength: payload.length,
    isSealed: false,
    lastUpdateTime: 123,
  };
}

describe("story previews", () => {
  it("keeps biography-only, ordinary-first, empty and mixed Archives distinct", async () => {
    const reader = {
      getStorySummaries: vi.fn(async () => [
        { state: state(1), initial },
        { state: state(1), initial: { ...initial, schemaId: STORY_ENVELOPE_SCHEMA_ID } },
        { state: state(0), initial: { ...initial, schemaId: ZeroHash } },
        { state: state(2), initial },
      ]),
      runner: { getCode: vi.fn(async () => concat(["0x00", payload])) },
    };
    const gateway = createPersonReadGateway(reader, new QueryCache());
    const rows = await gateway.getStoryPreviews(
      ["1", "2", "3", "4", "1"],
      new Set(["1", "2", "3"]),
    );
    expect(reader.getStorySummaries).toHaveBeenCalledExactlyOnceWith(["1", "2", "3", "4"]);
    expect(reader.runner.getCode).toHaveBeenCalledOnce();
    expect(rows.get("1")).toMatchObject({ nftPublicStory: "Cedar", nftPublicStoryTitle: "Memoir" });
    expect(rows.get("4")?.nftPublicStory).toBeUndefined();
    expect([...rows.values()].map(hasDetailedStory)).toEqual([false, true, false, true]);
  });

  it("bounds batches and verifies biography bytes before showing them", async () => {
    const reader = {
      getStorySummaries: vi.fn(async (ids: string[]) =>
        ids.map(() => ({ state: state(2), initial })),
      ),
      runner: { getCode: vi.fn(async () => "0x00ff") },
    };
    const ids = Array.from({ length: 101 }, (_, i) => String(i + 1));
    const gateway = createPersonReadGateway(reader, new QueryCache());
    const rows = await gateway.getStoryPreviews(ids, new Set(["101"]));
    expect(reader.getStorySummaries.mock.calls.map(([batch]) => batch.length)).toEqual([100, 1]);
    expect(reader.runner.getCode).toHaveBeenCalledOnce();
    expect(rows.get("101")?.biographyUnavailable).toBe(true);
    expect(rows.get("101")?.nftPublicStory).toBeUndefined();
    expect(hasDetailedStory(rows.get("101"))).toBe(true);
  });

  it.each(["unknown selector", "429 rate limited"])(
    "does not expand %s into individual reads",
    async (reason) => {
      const reader = {
        getStorySummaries: vi.fn().mockRejectedValue(new Error(reason)),
        getStoryState: vi.fn(),
        getStoryRecordRef: vi.fn(),
      };
      const gateway = createPersonReadGateway(reader, new QueryCache());
      await expect(gateway.getStoryPreviews(["1", "2"], new Set())).rejects.toThrow(reason);
      expect(reader.getStoryState).not.toHaveBeenCalled();
      expect(reader.getStoryRecordRef).not.toHaveBeenCalled();
    },
  );
});
