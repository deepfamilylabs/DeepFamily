import { useCallback, useEffect, useMemo, useState } from "react";
import { TTL } from "../../../shared/cache/ttl";
import { defaultErrorTranslator, getFriendlyErrorMessage } from "../../../shared/lib/errors";
import type { ParsedVersionDetails } from "../../../shared/clients/personReadGateway";
import { usePersonGateway } from "./usePersonGateway";

export interface UsePersonDetailsResult {
  data: ParsedVersionDetails | null;
  requestedAt?: number;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function usePersonDetails(
  personHash: string | null | undefined,
  versionIndex: number | null | undefined,
): UsePersonDetailsResult {
  const gateway = usePersonGateway();
  const target = useMemo(() => ({ gateway, personHash, versionIndex }), [gateway, personHash, versionIndex]);
  const [result, setResult] = useState<{
    target: typeof target;
    data: ParsedVersionDetails;
    requestedAt: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshRevision, setRefreshRevision] = useState(0);

  const refetch = useCallback(() => {
    setRefreshRevision((revision) => revision + 1);
    setResult(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (!gateway || !personHash || !versionIndex || versionIndex <= 0) return;
    let cancelled = false;
    const requestedAt = Date.now();
    setLoading(true);
    setError(null);

    gateway
      .getVersionDetails(personHash, versionIndex, { ttlMs: TTL.versionDetails })
      .then((result) => {
        if (!cancelled) {
          setResult({ target, data: result, requestedAt });
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            getFriendlyErrorMessage(
              err,
              defaultErrorTranslator as any,
              "Failed to fetch version details",
              { preferDetailsForUnknown: true },
            ),
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [gateway, personHash, versionIndex, target, refreshRevision]);

  const current = result?.target === target ? result : null;
  return { data: current?.data ?? null, requestedAt: current?.requestedAt, loading, error, refetch };
}
