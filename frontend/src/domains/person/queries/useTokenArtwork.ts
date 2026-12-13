import { useEffect, useMemo, useState } from "react";
import { useConfig, type AppConfig } from "../../config";
import { getScopedQueryClient } from "../../../shared/cache/queryClient";
import { TTL } from "../../../shared/cache/ttl";
import { createDeepFamilyContract } from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";

type ArtworkScope = Pick<AppConfig, "contractAddress" | "rpcUrl" | "chainId">;
type ArtworkReader = (tokenId: string | number) => Promise<string>;

// Share a single contract and renderer lookup across visible siblings. On a
// later visit check the renderer again, since governance can change the image.
async function getArtworkReader(scope: ArtworkScope): Promise<ArtworkReader> {
  const cache = getScopedQueryClient(scope);
  const key = "nft-artwork:renderer";
  const existing = cache.getInflight<ArtworkReader>(key);
  if (existing) return existing;

  const contract = createDeepFamilyContract(
    scope.contractAddress,
    getReadonlyProvider(scope.rpcUrl, scope.chainId),
  );
  const lookup = async (): Promise<ArtworkReader> => {
    const renderer: string = await contract.artworkRenderer();
    return (tokenId) =>
      cache.fetchQuery<string>(
        `nft-artwork:${renderer}:${tokenId}`,
        () => contract.tokenURI(tokenId),
        TTL.nftDetails,
      );
  };
  const pending = lookup();
  cache.setInflight(key, pending);
  try {
    return await pending;
  } finally {
    if (cache.getInflight(key) === pending) cache.deleteInflight(key);
  }
}

// Zooming out can reveal many nodes at once. Keep detail reads independent
// and drop queued thumbnails when the user scrolls past them.
const MAX_THUMBNAIL_READS = 4;
const pendingThumbnails = new Set<() => void>();
let activeReads = 0;

function enqueueThumbnail(load: () => Promise<void>) {
  const start = () => {
    pendingThumbnails.delete(start);
    activeReads++;
    void load().finally(() => {
      activeReads--;
      pendingThumbnails.values().next().value?.();
    });
  };
  if (activeReads < MAX_THUMBNAIL_READS) start();
  else pendingThumbnails.add(start);
  return () => pendingThumbnails.delete(start);
}

export function useTokenArtwork(tokenId: string | number | undefined, thumbnail: boolean) {
  const { contractAddress, rpcUrl, chainId } = useConfig();
  const request = useMemo(
    () => ({ contractAddress, rpcUrl, chainId, tokenId }),
    [contractAddress, rpcUrl, chainId, tokenId],
  );
  const [result, setResult] = useState<{ request: typeof request; uri: string }>();

  useEffect(() => {
    const { contractAddress, rpcUrl, tokenId } = request;
    if (!contractAddress || !rpcUrl || !tokenId || tokenId === "0") return;
    let current = true;
    let dequeue: (() => void) | undefined;
    void getArtworkReader(request)
      .then((read) => {
        if (!current) return;
        const load = async () => {
          try {
            const uri = await read(tokenId);
            if (current) setResult({ request, uri });
          } catch {
            // A failed token URI leaves the placeholder and profile visible.
          }
        };
        if (thumbnail) dequeue = enqueueThumbnail(load);
        else void load();
      })
      .catch(() => {
        // The active renderer was unavailable for this batch.
      });
    return () => {
      current = false;
      dequeue?.();
    };
  }, [request, thumbnail]);

  return result?.request === request ? result.uri : undefined;
}
