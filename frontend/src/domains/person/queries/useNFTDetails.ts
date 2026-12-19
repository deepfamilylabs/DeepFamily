import { useCallback, useEffect, useMemo, useState } from "react";
import { TTL } from "../../../shared/cache/ttl";
import { defaultErrorTranslator, getFriendlyErrorMessage } from "../../../shared/lib/errors";
import type { ParsedNftDetails } from "../../../shared/clients/personReadGateway";
import { hasToken } from "../../../shared/model/versionView";
import { usePersonGateway } from "./usePersonGateway";

export interface UseNFTDetailsResult {
  data: ParsedNftDetails | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useNFTDetails(
  tokenId: string | null | undefined,
): UseNFTDetailsResult {
  const gateway = usePersonGateway();
  const target = useMemo(() => ({ gateway, tokenId }), [gateway, tokenId]);
  const [result, setResult] = useState<{ target: typeof target; data: ParsedNftDetails } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshRevision, setRefreshRevision] = useState(0);

  const refetch = useCallback(() => {
    setRefreshRevision((revision) => revision + 1);
    setResult(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (!gateway || !tokenId || !hasToken(tokenId)) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    gateway
      .getNFTDetails(tokenId, { ttlMs: TTL.nftDetails })
      .then((result) => {
        if (!cancelled) {
          setResult({ target, data: result });
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            getFriendlyErrorMessage(
              err,
              defaultErrorTranslator as any,
              "Failed to fetch NFT details",
              { preferDetailsForUnknown: true },
            ),
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [gateway, tokenId, target, refreshRevision]);

  return { data: result?.target === target ? result.data : null, loading, error, refetch };
}
