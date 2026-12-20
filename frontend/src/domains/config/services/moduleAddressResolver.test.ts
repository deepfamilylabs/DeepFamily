import { describe, expect, it, beforeEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  provider: {},
  reader: {
    DEEP_FAMILY: vi.fn(),
    ARCHIVE: vi.fn(),
    getVersionSummaries: vi.fn(),
    getStorySummaries: vi.fn(),
    getVersionLinks: vi.fn(),
    listVersionEndorsements: vi.fn(),
  },
  deepFamily: {
    deepFamilyToken: vi.fn(),
    archive: vi.fn(),
  },
  getReadonlyProvider: vi.fn(),
  createDeepFamilyReaderContract: vi.fn(),
  createDeepFamilyContract: vi.fn(),
}));

vi.mock("../../../shared/clients/providerRegistry", () => ({
  getReadonlyProvider: mocks.getReadonlyProvider,
}));

vi.mock("../../../shared/clients/contractFactory", () => ({
  createDeepFamilyReaderContract: mocks.createDeepFamilyReaderContract,
  createDeepFamilyContract: mocks.createDeepFamilyContract,
}));

import { resolveModuleAddresses } from "./moduleAddressResolver";

const readerAddress = "0x0000000000000000000000000000000000000101";
const mainAddress = "0x0000000000000000000000000000000000000202";
const tokenAddress = "0x0000000000000000000000000000000000000404";

describe("resolveModuleAddresses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getReadonlyProvider.mockReturnValue(mocks.provider);
    mocks.createDeepFamilyReaderContract.mockReturnValue(mocks.reader);
    mocks.createDeepFamilyContract.mockReturnValue(mocks.deepFamily);
    mocks.reader.DEEP_FAMILY.mockResolvedValue(mainAddress);
    const archive = "0x0000000000000000000000000000000000000303";
    mocks.reader.ARCHIVE.mockResolvedValue(archive);
    mocks.deepFamily.archive.mockResolvedValue(archive);
    mocks.reader.getVersionSummaries.mockResolvedValue([]);
    mocks.reader.getStorySummaries.mockResolvedValue([]);
    mocks.reader.getVersionLinks.mockResolvedValue([]);
    mocks.reader.listVersionEndorsements.mockResolvedValue({
      items: [], hasMore: false, nextOffset: 0n,
    });
    mocks.deepFamily.deepFamilyToken.mockResolvedValue(tokenAddress);
  });

  it("resolves main and token addresses from the reader entrypoint", async () => {
    await expect(
      resolveModuleAddresses({
        rpcUrl: "http://rpc.local",
        chainId: 31337,
        readerAddress,
      }),
    ).resolves.toEqual({
      readerAddress,
      contractAddress: mainAddress,
      tokenAddress,
    });

    expect(mocks.createDeepFamilyReaderContract).toHaveBeenCalledWith(
      readerAddress,
      mocks.provider,
    );
    expect(mocks.createDeepFamilyContract).toHaveBeenCalledWith(mainAddress, mocks.provider);
  });

  it("rejects old batch selectors and mismatched archive bindings", async () => {
    const options = { rpcUrl: "http://rpc.local", readerAddress };
    mocks.reader.getVersionSummaries.mockRejectedValueOnce(new Error("unknown selector"));
    await expect(resolveModuleAddresses(options)).rejects.toThrow(/unknown selector/);
    mocks.reader.getStorySummaries.mockRejectedValueOnce(new Error("unknown story selector"));
    await expect(resolveModuleAddresses(options)).rejects.toThrow(/unknown story selector/);
    mocks.reader.getVersionLinks.mockRejectedValueOnce(new Error("unknown links selector"));
    await expect(resolveModuleAddresses(options)).rejects.toThrow(/unknown links selector/);
    mocks.reader.listVersionEndorsements.mockRejectedValueOnce(new Error("missing viewer selector"));
    await expect(resolveModuleAddresses(options)).rejects.toThrow(/missing viewer selector/);
    mocks.reader.ARCHIVE.mockResolvedValueOnce(tokenAddress);
    await expect(resolveModuleAddresses(options)).rejects.toThrow(/Incompatible/);
  });

  it("rejects invalid reader addresses before making chain calls", async () => {
    await expect(
      resolveModuleAddresses({
        rpcUrl: "http://rpc.local",
        readerAddress: "not-an-address",
      }),
    ).rejects.toThrow(/Invalid reader address/);

    expect(mocks.getReadonlyProvider).not.toHaveBeenCalled();
  });
});
