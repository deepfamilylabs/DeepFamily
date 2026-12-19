import { id } from "ethers";
import { PROTOCOL_GENERATION } from "@deepfamily/protocol-core";

export interface TreeStorageScopeInput {
  chainId?: number | null;
  rpcUrl?: string | null;
  contractAddress?: string | null;
  readerAddress?: string | null;
  protocolGeneration?: string;
  viewer?: string | null;
}

export function buildTreeStorageNamespace(input: TreeStorageScopeInput): string {
  const generation = input.protocolGeneration ?? PROTOCOL_GENERATION;
  const chain = input.chainId ? String(input.chainId) : "no-chain";
  const proxy = input.contractAddress?.toLowerCase() || "no-contract";
  const reader = input.readerAddress?.toLowerCase() || "no-reader";
  // RPC URLs can contain credentials. Do not persist the URL in an IndexedDB key.
  const endpoint = id(input.rpcUrl?.trim() || "");
  const base = `df.cache::${generation}::${chain}::${proxy}::${reader}::${endpoint}`;
  return input.viewer ? `${base}::viewer:${input.viewer.toLowerCase()}` : base;
}
