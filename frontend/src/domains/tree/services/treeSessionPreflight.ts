interface TreeRootCheckApi {
  getVersionDetails: (personHash: string, versionIndex: number) => Promise<unknown>;
}

export async function ensureTreeProviderReady(provider: any): Promise<void> {
  await provider?.send?.("eth_chainId", []);
}

export async function ensureTreeRootExists(options: {
  api: TreeRootCheckApi;
  rootHash: string;
  rootVersionIndex: number;
}): Promise<void> {
  await options.api.getVersionDetails(options.rootHash, Number(options.rootVersionIndex));
}
