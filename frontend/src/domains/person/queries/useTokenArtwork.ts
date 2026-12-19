import { useEffect, useMemo, useState } from "react";
import { useConfig, type AppConfig } from "../../config";
import { getScopedQueryClient } from "../../../shared/cache/queryClient";
import { nftKey } from "../../../shared/cache/queryKeys";
import { TTL } from "../../../shared/cache/ttl";
import { createDeepFamilyContract, createDeepFamilyReaderContract } from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";
import { parseNftProfile, type ParsedNftDetails } from "../../../shared/model/personDetailParsers";
import { hasToken } from "../../../shared/model/versionView";

type ArtworkScope = Pick<AppConfig, "readerAddress" | "contractAddress" | "rpcUrl" | "chainId">;

function artworkContract(scope: ArtworkScope) {
  return createDeepFamilyContract(
    scope.contractAddress,
    getReadonlyProvider(scope.rpcUrl, scope.chainId),
  );
}

// Pickers can have just the token ID. Reuse the normal detail read whenever available.
async function hasPortrait(scope: ArtworkScope, tokenId: string | number) {
  const cache = getScopedQueryClient(scope);
  const key = nftKey(tokenId);
  const details = cache.get<ParsedNftDetails>(key, TTL.nftDetails) ??
    await cache.getInflight<ParsedNftDetails>(key);
  if (details?.core.hasAvatar !== undefined) return details.core.hasAvatar;

  return cache.fetchQuery(`${key}:has-avatar`, async () => {
    const reader = createDeepFamilyReaderContract(
      scope.readerAddress,
      getReadonlyProvider(scope.rpcUrl, scope.chainId),
    );
    return parseNftProfile(await reader.getNFTProfile(tokenId)).hasAvatar === true;
  }, TTL.nftDetails);
}

function readArtwork(scope: ArtworkScope, tokenId: string | number) {
  return getScopedQueryClient(scope).fetchQuery<string>(
    `${nftKey(tokenId)}:artwork`,
    () => artworkContract(scope).tokenURI(tokenId),
    TTL.nftDetails,
  );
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
  const { contractAddress, readerAddress, rpcUrl, chainId } = useConfig();
  const request = useMemo(
    () => ({ contractAddress, readerAddress, rpcUrl, chainId, tokenId, hasAvatar }),
    [contractAddress, readerAddress, rpcUrl, chainId, tokenId, hasAvatar],
  );
  const [result, setResult] = useState<{ request: typeof request; uri: string }>();

  useEffect(() => {
    const { contractAddress, rpcUrl, tokenId, hasAvatar } = request;
    if (!contractAddress || !rpcUrl || !tokenId || !hasToken(tokenId) || hasAvatar === false) return;
    let current = true;
    const load = async () => {
      try {
        if (hasAvatar === undefined && !(await hasPortrait(request, tokenId))) return;
        if (!current) return;
        const uri = await readArtwork(request, tokenId);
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
