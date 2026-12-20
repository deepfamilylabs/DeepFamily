// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildStoryDataResult, type StoryRecord, type StoryMetadata } from "../../../shared/model";
import { TTL } from "../../../shared/cache/ttl";
import { useTokenDetail } from "./useTokenDetail";
import { useNFTDetails } from "./useNFTDetails";
import { usePersonDetails } from "./usePersonDetails";
import { useStoryData } from "./useStoryData";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

const createDeferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const mocks = vi.hoisted(() => ({
  gateway: {
    getVersionDetails: vi.fn(),
    getNFTDetails: vi.fn(),
    getTokenDetail: vi.fn(),
    getCompleteStory: vi.fn(),
  },
  gatewayEnabled: true,
}));

vi.mock("./usePersonGateway", () => ({
  usePersonGateway: () => (mocks.gatewayEnabled ? mocks.gateway : null),
}));

const storyMetadata = (overrides: Partial<StoryMetadata> = {}): StoryMetadata => ({
  totalRecords: 0,
  totalPayloadLength: 0,
  isSealed: false,
  lastUpdateTime: 0,
  recordsHead: "",
  ...overrides,
});

const storyRecord = (recordIndex: number, content: string): StoryRecord => ({
  title: "",
  recordIndex,
  payloadHash: `0x${String(recordIndex + 1)
    .repeat(64)
    .slice(0, 64)}`,
  content,
  timestamp: 100 + recordIndex,
  author: "0x00000000000000000000000000000000000000aa",
  recordType: 0,
  attachmentURI: "",
});

describe("person query hooks", () => {
  beforeEach(() => {
    mocks.gatewayEnabled = true;
    mocks.gateway.getVersionDetails.mockReset();
    mocks.gateway.getNFTDetails.mockReset();
    mocks.gateway.getTokenDetail.mockReset();
    mocks.gateway.getCompleteStory.mockReset();
  });

  it("refetches a missing person even when clearing data leaves the same null value", async () => {
    mocks.gateway.getVersionDetails.mockResolvedValue(null);
    const { result } = renderHook(() => usePersonDetails("0xperson", 2));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mocks.gateway.getVersionDetails).toHaveBeenCalledTimes(1);
    act(() => result.current.refetch());
    await waitFor(() => expect(mocks.gateway.getVersionDetails).toHaveBeenCalledTimes(2));
  });

  it("usePersonDetails fetches version details with TTL and exposes loading/data", async () => {
    const deferred = createDeferred<any>();
    mocks.gateway.getVersionDetails.mockReturnValue(deferred.promise);

    const { result } = renderHook(() => usePersonDetails("0xperson", 2));

    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(mocks.gateway.getVersionDetails).toHaveBeenCalledWith("0xperson", 2, {
      ttlMs: TTL.versionDetails,
    });

    await act(async () => {
      deferred.resolve({
        version: { fatherHash: "0xfather" },
        endorsementCount: 7,
        latestTokenId: "43",
        pinnedTokenId: "42",
        displayTokenId: "42",
      });
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toMatchObject({
      endorsementCount: 7,
      latestTokenId: "43",
      pinnedTokenId: "42",
      displayTokenId: "42",
      version: { fatherHash: "0xfather" },
    });
    expect(result.current.error).toBeNull();
  });

  it("usePersonDetails stays disabled without a gateway or valid key", () => {
    mocks.gatewayEnabled = false;
    const disabledGateway = renderHook(() => usePersonDetails("0xperson", 2));
    expect(disabledGateway.result.current).toMatchObject({
      data: null,
      loading: false,
      error: null,
    });

    mocks.gatewayEnabled = true;
    const invalidVersion = renderHook(() => usePersonDetails("0xperson", 0));
    expect(invalidVersion.result.current.loading).toBe(false);
    expect(mocks.gateway.getVersionDetails).not.toHaveBeenCalled();
  });

  it("retains the editor during a background refresh only while its token is unchanged", async () => {
    const pending = createDeferred<any>();
    const second = createDeferred<any>();
    const original = { node: { tokenId: "42" }, story: { records: [] } };
    mocks.gateway.getTokenDetail.mockResolvedValueOnce(original)
      .mockReturnValueOnce(pending.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook((id) => useTokenDetail(id), { initialProps: "42" });
    await waitFor(() => expect(result.current.detail).toBe(original));
    act(() => result.current.refetch({ keepData: true }));
    expect(result.current.loading).toBe(true);
    expect(result.current.detail).toBe(original);
    rerender("43");
    expect(result.current.detail).toBeUndefined();
    await act(async () => pending.resolve(original));
    expect(result.current.detail).toBeUndefined();
    await act(async () => second.resolve({ node: { tokenId: "43" } }));
    expect(result.current.detail?.node.tokenId).toBe("43");
    expect(mocks.gateway.getNFTDetails).not.toHaveBeenCalled();
    expect(mocks.gateway.getCompleteStory).not.toHaveBeenCalled();
  });

  it("useNFTDetails skips zero token ids and surfaces gateway errors", async () => {
    const skipped = renderHook(() => useNFTDetails("0"));
    expect(skipped.result.current.loading).toBe(false);
    expect(mocks.gateway.getNFTDetails).not.toHaveBeenCalled();

    mocks.gateway.getNFTDetails.mockRejectedValue(new Error("nft unavailable"));
    const failed = renderHook(() => useNFTDetails("42"));

    await waitFor(() => expect(failed.result.current.loading).toBe(false));
    expect(mocks.gateway.getNFTDetails).toHaveBeenCalledWith("42", {
      ttlMs: TTL.nftDetails,
    });
    expect(failed.result.current.data).toBeNull();
    expect(failed.result.current.error).toBe("nft unavailable");
  });

  it("useStoryData fetches metadata and records into a story result", async () => {
    const records = [storyRecord(0, "hello"), storyRecord(1, "world")];
    const metadata = storyMetadata({
      totalRecords: 2, totalPayloadLength: 10, isSealed: true, lastUpdateTime: 123, recordsHead: "0xstory",
    });
    mocks.gateway.getCompleteStory.mockResolvedValue(buildStoryDataResult(records, metadata, 0));

    const { result } = renderHook(() => useStoryData("42"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mocks.gateway.getCompleteStory).toHaveBeenCalledWith("42", 50, expect.any(Function));
    expect(result.current.error).toBeNull();
    expect(result.current.data?.metadata.totalRecords).toBe(2);
    expect(result.current.data?.records.map((record) => record.content)).toEqual([
      "hello",
      "world",
    ]);
    expect(result.current.data?.fullStory).toBe("helloworld");
  });

  it("useStoryData handles empty stories and gateway errors", async () => {
    mocks.gateway.getCompleteStory.mockResolvedValue(buildStoryDataResult([], storyMetadata(), 0));
    const empty = renderHook(() => useStoryData("7"));

    await waitFor(() => expect(empty.result.current.loading).toBe(false));
    expect(empty.result.current.data?.records).toEqual([]);
    expect(empty.result.current.data?.fullStory).toBe("");
    expect(mocks.gateway.getCompleteStory).toHaveBeenCalledOnce();

    mocks.gateway.getCompleteStory.mockReset();
    mocks.gateway.getCompleteStory.mockRejectedValue(new Error("story unavailable"));
    const failed = renderHook(() => useStoryData("8"));

    await waitFor(() => expect(failed.result.current.loading).toBe(false));
    expect(failed.result.current.data).toBeNull();
    expect(failed.result.current.error).toBe("story unavailable");
  });
});
