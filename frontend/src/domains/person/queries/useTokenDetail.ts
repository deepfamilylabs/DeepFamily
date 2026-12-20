import { useCallback, useEffect, useMemo, useState } from "react";
import type { TokenDetail } from "../../../shared/clients/personReadGateway";
import { hasToken } from "../../../shared/model/versionView";
import { usePersonGateway } from "./usePersonGateway";

/** One request identity for the token, its current owner and the verified archive. */
export function useTokenDetail(tokenId?: string) {
  const gateway = usePersonGateway();
  const [revision, setRevision] = useState(0);
  const request = useMemo(() => ({ gateway, tokenId, revision }), [gateway, tokenId, revision]);
  const [result, setResult] = useState<{
    request: typeof request;
    detail?: TokenDetail;
    error?: unknown;
  }>();

  const refetch = useCallback((options?: { keepData?: boolean }) => {
    if (!options?.keepData) setResult(undefined);
    setRevision((value) => value + 1);
  }, []);
  const retry = useCallback(() => refetch(), [refetch]);

  useEffect(() => {
    const { gateway, tokenId } = request;
    if (!tokenId || !hasToken(tokenId)) return;
    if (!gateway) {
      setResult({ request, error: new Error("Reader unavailable") });
      return;
    }
    let cancelled = false;
    void gateway
      .getTokenDetail(tokenId, () => cancelled)
      .then(
        (detail) => {
          if (!cancelled) setResult({ request, detail });
        },
        (error) => {
          if (!cancelled) setResult({ request, error });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [request]);

  const current = result?.request === request ? result : undefined;
  return {
    // In-place revalidation may retain data only for the same token and chain context.
    detail:
      result && result.request.gateway === gateway && result.request.tokenId === tokenId
        ? result.detail
        : undefined,
    error: current?.error,
    loading: hasToken(tokenId) && !current,
    retry,
    refetch,
  };
}
