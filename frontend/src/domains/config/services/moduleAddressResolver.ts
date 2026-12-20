import { ethers } from "ethers";
import { createSnapshotReader } from "../../../shared/clients/readSnapshot";
import { QueryCache } from "../../../shared/cache/QueryCache";
import {
  createDeepFamilyContract,
  createDeepFamilyReaderContract,
} from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";

export type ResolvedModuleAddresses = {
  readerAddress: string;
  contractAddress: string;
  tokenAddress: string;
};

export type ResolveModuleAddressesInput = {
  rpcUrl: string;
  chainId?: number | null;
  readerAddress: string;
};

function normalizeAddress(address: string, label: string): string {
  if (!ethers.isAddress(address) || ethers.getAddress(address) === ethers.ZeroAddress) {
    throw new Error(`Invalid ${label} address`);
  }
  return ethers.getAddress(address);
}

export async function resolveModuleAddresses({
  rpcUrl,
  chainId,
  readerAddress,
}: ResolveModuleAddressesInput): Promise<ResolvedModuleAddresses> {
  const normalizedReader = normalizeAddress(readerAddress, "reader");
  if (!rpcUrl.trim()) throw new Error("RPC URL is required to resolve module addresses");

  const provider = getReadonlyProvider(rpcUrl, chainId);
  const reader = createDeepFamilyReaderContract(normalizedReader, provider);

  // Probe the actual batch selectors before exposing an incompatible deployment to the UI.
  return createSnapshotReader(reader, new QueryCache()).run(async ({ call, callContract }) => {
    const contractAddress = normalizeAddress(await call("DEEP_FAMILY"), "DeepFamily");
    const family = createDeepFamilyContract(contractAddress, provider);
    const [token, archive, readerArchive, versions, stories, links, stats] = await Promise.all([
      callContract(family, "deepFamilyToken"),
      callContract(family, "archive"),
      call("ARCHIVE"),
      call("getVersionSummaries", [], ethers.ZeroAddress),
      call("getStorySummaries", []),
      call("getVersionLinks", []),
      call("listVersionEndorsements", ethers.id("Reader probe"), 0, 0, ethers.ZeroAddress),
    ]);
    if (
      normalizeAddress(archive, "archive") !== normalizeAddress(readerArchive, "reader archive") ||
      versions.length !== 0 ||
      stories.length !== 0 ||
      links.length !== 0 ||
      stats.items.length !== 0 ||
      stats.hasMore ||
      stats.nextOffset !== 0n
    )
      throw new Error("Incompatible Reader deployment");
    return {
      readerAddress: normalizedReader,
      contractAddress,
      tokenAddress: normalizeAddress(token, "DeepFamily token"),
    };
  });
}
