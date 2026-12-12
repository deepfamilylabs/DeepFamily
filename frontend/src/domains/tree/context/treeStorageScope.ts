import { PROTOCOL_GENERATION } from "@deepfamily/protocol-core";

export interface TreeStorageScopeInput {
  chainId?: number | null;
  contractAddress?: string | null;
  protocolGeneration?: string;
  viewer?: string | null;
}

export function buildTreeStorageNamespace(input: TreeStorageScopeInput): string {
  const generation = input.protocolGeneration ?? PROTOCOL_GENERATION;
  const chain = input.chainId ? String(input.chainId) : "no-chain";
  const proxy = input.contractAddress?.toLowerCase() || "no-contract";
  const base = `df.cache::${generation}::${chain}::${proxy}`;
  return input.viewer ? `${base}::viewer:${input.viewer.toLowerCase()}` : base;
}
