import { useEffect, useMemo, useState } from "react";
import { useConfig, type AppConfig } from "../../config";
import { buildQueryCacheScope, getScopedQueryClient } from "../../../shared/cache/queryClient";
import { nftKey } from "../../../shared/cache/queryKeys";
import { TTL } from "../../../shared/cache/ttl";
import {
  createDeepFamilyContract,
  createDeepFamilyReaderContract,
} from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";
import { profilesAt } from "../../../shared/clients/familyBatches";
import { createSnapshotReader } from "../../../shared/clients/readSnapshot";
import type { ParsedNftDetails } from "../../../shared/model/personDetailParsers";
import { hasToken } from "../../../shared/model/versionView";

type ArtworkScope = Pick<AppConfig, "readerAddress" | "contractAddress" | "rpcUrl" | "chainId">;

function artworkContract(scope: ArtworkScope) {
  return createDeepFamilyContract(
    scope.contractAddress,
    getReadonlyProvider(scope.rpcUrl, scope.chainId),
  );
}

// Coalesce visible token IDs within a render, keeping chains and collections isolated.
const pendingProfiles = new Map<string, { ids: string[]; rows: ReturnType<typeof profilesAt> }>();

async function portraitFlag(scope: ArtworkScope, id: string) {
  const key = buildQueryCacheScope(scope);
  let batch = pendingProfiles.get(key);
  if (!batch) {
    const ids: string[] = [];
    const rows = Promise.resolve().then(() => {
      pendingProfiles.delete(key);
      const reader = createDeepFamilyReaderContract(
        scope.readerAddress,
        getReadonlyProvider(scope.rpcUrl, scope.chainId),
      );
      const snapshots = createSnapshotReader(reader, getScopedQueryClient(scope));
      return snapshots.run((snapshot) => profilesAt(snapshot, ids));
    });
    batch = { ids, rows };
    pendingProfiles.set(key, batch);
  }
  batch.ids.push(id);
  const profile = (await batch.rows).get(id)!;
  if ("error" in profile) throw profile.error;
  return profile.value.hasAvatar === true;
}

// A version page supplies this flag directly. Standalone token links may have only an ID.
async function hasPortrait(scope: ArtworkScope, tokenId: string | number) {
  const cache = getScopedQueryClient(scope);
  const key = nftKey(tokenId);
  const details =
    cache.get<ParsedNftDetails>(key, TTL.nftDetails) ??
    (await cache.getInflight<ParsedNftDetails>(key));
  if (details?.core.hasAvatar !== undefined) return details.core.hasAvatar;

  return cache.fetchQuery(
    `${key}:has-avatar`,
    () => portraitFlag(scope, String(tokenId)),
    TTL.nftDetails,
  );
}

// Images are immutable mint payloads. tokenURI has no batch selector.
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
    if (!contractAddress || !rpcUrl || !tokenId || !hasToken(tokenId) || hasAvatar === false)
      return;
    let current = true;
    let dequeue: (() => void) | undefined;
    const load = async () => {
      try {
        const uri = await readArtwork(request, tokenId);
        if (current) setResult({ request, uri });
      } catch {
        // An unavailable portrait must not prevent viewing the profile.
      }
    };
    const display = () => {
      if (!current) return;
      if (thumbnail) dequeue = enqueueThumbnail(load);
      else void load();
    };
    if (hasAvatar) display();
    else
      void hasPortrait(request, tokenId)
        .then((available) => {
          if (available) display();
        })
        .catch(() => undefined);
    return () => {
      current = false;
      dequeue?.();
    };
  }, [request, thumbnail]);

  return result?.request === request ? result.uri : undefined;
}
