// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTokenDetail } from "./useTokenDetail";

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
  gateway: { getTokenDetail: vi.fn() },
  gatewayEnabled: true,
}));

vi.mock("./usePersonGateway", () => ({
  usePersonGateway: () => (mocks.gatewayEnabled ? mocks.gateway : null),
}));

describe("useTokenDetail", () => {
  beforeEach(() => {
    mocks.gatewayEnabled = true;
    mocks.gateway.getTokenDetail.mockReset();
  });

  it("retains the editor during a background refresh only while its token is unchanged", async () => {
    const pending = createDeferred<any>();
    const second = createDeferred<any>();
    const original = { node: { tokenId: "42" }, story: { records: [] } };
    mocks.gateway.getTokenDetail
      .mockResolvedValueOnce(original)
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(second.promise);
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
  });

  it("skips empty token ids, reports a missing or failing gateway and retries", async () => {
    const skipped = renderHook(() => useTokenDetail("0"));
    expect(skipped.result.current.loading).toBe(false);
    expect(mocks.gateway.getTokenDetail).not.toHaveBeenCalled();

    mocks.gatewayEnabled = false;
    const disabled = renderHook(() => useTokenDetail("42"));
    await waitFor(() =>
      expect(disabled.result.current.error).toEqual(new Error("Reader unavailable")),
    );

    mocks.gatewayEnabled = true;
    mocks.gateway.getTokenDetail.mockRejectedValueOnce(new Error("nft unavailable"));
    const failed = renderHook(() => useTokenDetail("42"));
    await waitFor(() => expect(failed.result.current.error).toEqual(new Error("nft unavailable")));
    expect(failed.result.current).toMatchObject({ detail: undefined, loading: false });

    const detail = { node: { tokenId: "42" } };
    mocks.gateway.getTokenDetail.mockResolvedValueOnce(detail);
    act(() => failed.result.current.retry());
    expect(failed.result.current).toMatchObject({ error: undefined, loading: true });
    await waitFor(() => expect(failed.result.current.detail).toBe(detail));
  });
});
