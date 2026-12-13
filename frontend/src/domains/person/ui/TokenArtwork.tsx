import { useEffect, useMemo, useState } from "react";
import { useConfig } from "../../config";
import { getScopedQueryClient } from "../../../shared/cache/queryClient";
import { TTL } from "../../../shared/cache/ttl";
import { createDeepFamilyContract } from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";
import { NftArtwork } from "../../../shared/ui/NftArtwork";

// Only mounted on a token detail surface. Keep the large data URI out of tree snapshots.
export function TokenArtwork({ tokenId }: { tokenId?: string | number }) {
  const { contractAddress, rpcUrl, chainId } = useConfig();
  const request = useMemo(
    () => ({ contractAddress, rpcUrl, chainId, tokenId }),
    [contractAddress, rpcUrl, chainId, tokenId],
  );
  const [result, setResult] = useState<{ request: typeof request; uri: string }>();

  useEffect(() => {
    const { contractAddress, rpcUrl, chainId, tokenId } = request;
    if (!contractAddress || !rpcUrl || !tokenId || tokenId === "0") return;
    let current = true;
    const cache = getScopedQueryClient(request);
    const load = async () => {
      const contract = createDeepFamilyContract(
        contractAddress,
        getReadonlyProvider(rpcUrl, chainId),
      );
      // Governance can change the image without changing the token or its profile.
      const renderer: string = await contract.artworkRenderer();
      if (!current) return;
      const uri = await cache.fetchQuery<string>(
        `nft-artwork:${renderer}:${tokenId}`,
        () => contract.tokenURI(tokenId),
        TTL.nftDetails,
      );
      if (current) setResult({ request, uri });
    };
    void load().catch(() => {
      // The serial and independently fetched profile remain available without artwork.
    });
    return () => {
      current = false;
    };
  }, [request]);

  return result?.request === request ? <NftArtwork tokenURI={result.uri} /> : null;
}
