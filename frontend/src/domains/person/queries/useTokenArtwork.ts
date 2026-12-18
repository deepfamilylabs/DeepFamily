import { useEffect, useMemo, useState } from "react";
import { useConfig, type AppConfig } from "../../config";
import { getScopedQueryClient } from "../../../shared/cache/queryClient";
import { nftKey } from "../../../shared/cache/queryKeys";
import { TTL } from "../../../shared/cache/ttl";
import { createDeepFamilyContract } from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";
import { parseNftProfile, type ParsedNftDetails } from "../../../shared/model/personDetailParsers";

type ArtworkScope = Pick<AppConfig, "contractAddress" | "rpcUrl" | "chainId">;
type ArtworkReader = (tokenId: string | number) => Promise<string>;

// The profile is authoritative even on older deployments that return generated artwork.
// Pickers can have just the token ID. Reuse the normal detail read whenever available.
async function hasPortrait(scope: ArtworkScope, tokenId: string | number) {
  const cache = getScopedQueryClient(scope);
  const key = nftKey(tokenId);
  const details = cache.get<ParsedNftDetails>(key, TTL.nftDetails) ??
    await cache.getInflight<ParsedNftDetails>(key);
  if (details?.core.hasAvatar !== undefined) return details.core.hasAvatar;

  return cache.fetchQuery(`${key}:has-avatar`, async () => {
    const contract = createDeepFamilyContract(
      scope.contractAddress,
      getReadonlyProvider(scope.rpcUrl, scope.chainId),
    );
    return parseNftProfile(await contract.getNFTProfile(tokenId)).hasAvatar === true;
  }, TTL.nftDetails);
}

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

export function useTokenArtwork(
  tokenId: string | number | undefined,
  thumbnail: boolean,
  hasAvatar?: boolean,
) {
  const { contractAddress, rpcUrl, chainId } = useConfig();
  const request = useMemo(
    () => ({ contractAddress, rpcUrl, chainId, tokenId, hasAvatar }),
    [contractAddress, rpcUrl, chainId, tokenId, hasAvatar],
  );
  const [result, setResult] = useState<{ request: typeof request; uri: string }>();

  useEffect(() => {
    const { contractAddress, rpcUrl, tokenId, hasAvatar } = request;
    if (!contractAddress || !rpcUrl || !tokenId || tokenId === "0" || hasAvatar === false) return;
    let current = true;
    const load = async () => {
      try {
        if (hasAvatar === undefined && !(await hasPortrait(request, tokenId))) return;
        if (!current) return;
        const read = await getArtworkReader(request);
        if (!current) return;
        const uri = await read(tokenId);
        if (current) setResult({ request, uri });
      } catch {
        // An unavailable portrait must not prevent viewing the profile.
      }
    };
    const dequeue = thumbnail ? enqueueThumbnail(load) : undefined;
    if (!thumbnail) void load();
    return () => {
      current = false;
      dequeue?.();
    };
  }, [request, thumbnail]);

  return result?.request === request ? result.uri : undefined;
}
