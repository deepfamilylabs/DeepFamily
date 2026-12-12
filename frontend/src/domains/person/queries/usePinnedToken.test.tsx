// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { Interface } from "ethers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeepFamily from "../../../abi/DeepFamily.json";
import { usePinnedToken } from "./usePinnedToken";

const family = "0x" + "11".repeat(20);
const account = "0x" + "22".repeat(20);
const other = "0x" + "33".repeat(20);
const personHash = "0x" + "44".repeat(32);
const hash = "0x" + "55".repeat(32);
const iface = new Interface(DeepFamily.abi);
const send = vi.fn();
const refresh = vi.fn();
const provider = { getBlockNumber: vi.fn(), send: vi.fn() };
const signer = { provider, getAddress: async () => account };

vi.mock("../../config", () => ({ useConfig: () => ({ chainId: 1, contractAddress: family }) }));
vi.mock("../../wallet", () => ({ useWallet: () => ({ chainId: 1, signer, address: account }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../../shared/clients/contractFactory", () => ({
  createDeepFamilyContract: () => ({ interface: iface, setPinnedTokenId: send }),
}));

function transaction(id: bigint, viewer = account) {
  const event = iface.encodeEventLog(iface.getEvent("PinnedTokenChanged")!, [personHash, 1, viewer, id]);
  const logs = [{ address: family, ...event }];
  return {
    hash, from: account, to: family, value: 0n, chainId: 1n, nonce: 4,
    data: iface.encodeFunctionData("setPinnedTokenId", [personHash, 1, id]),
    wait: async () => ({ status: 1, blockNumber: 10, hash, logs }),
  };
}

describe("pinning an NFT", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    provider.getBlockNumber.mockResolvedValue(9);
    provider.send.mockImplementation(async (method: string) => method === "eth_chainId" ? "0x1" : [account]);
  });
  afterEach(cleanup);

  it.each(["0", "9007199254740993"])("submits the exact ID %s once per action", async (id) => {
    send.mockResolvedValue(transaction(BigInt(id)));
    const { result } = renderHook(() => usePinnedToken(personHash, 1, refresh));
    await act(async () => {
      await Promise.all([result.current.setPin(id), result.current.setPin(id)]);
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(personHash, 1, BigInt(id));
    expect(refresh).toHaveBeenCalledExactlyOnceWith({ personHash, versionIndex: 1, account, pinnedTokenId: id });
    expect(result.current.error).toBeUndefined();
  });

  it("leaves the displayed token alone after rejection or an unrelated receipt", async () => {
    send.mockRejectedValueOnce(Object.assign(new Error("Rejected"), { code: 4001 }))
      .mockResolvedValueOnce(transaction(9n, other));
    const { result } = renderHook(() => usePinnedToken(personHash, 1, refresh));
    for (let attempt = 0; attempt < 2; attempt++) {
      await act(() => result.current.setPin("9"));
      expect(result.current.error).toBeTruthy();
      expect(result.current.busy).toBe(false);
      expect(refresh).not.toHaveBeenCalled();
    }
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("stops when the selected wallet changes before signature", async () => {
    provider.send.mockImplementation(async (method: string) => method === "eth_chainId" ? "0x1" : [other]);
    const { result } = renderHook(() => usePinnedToken(personHash, 1, refresh));
    await act(() => result.current.setPin("8"));
    expect(send).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(result.current.error).toBeTruthy();
  });
});
