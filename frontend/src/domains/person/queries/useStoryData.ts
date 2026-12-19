import { useCallback, useEffect, useMemo, useState } from "react";
import { defaultErrorTranslator, getFriendlyErrorMessage } from "../../../shared/lib/errors";
import type { StoryDataResult } from "../../../shared/model";
import { hasToken } from "../../../shared/model/versionView";
import { usePersonGateway } from "./usePersonGateway";

const STORY_PAGE_SIZE = 50;

export interface UseStoryDataResult {
  data: StoryDataResult | null;
  loading: boolean;
  error: string | null;
  /**
   * Refetch from the chain. By default the current data is dropped first, so
   * consumers fall back to their loading state; `keepData` revalidates in place
   * instead, for refreshes the reader did not ask for and should not have to
   * watch.
   */
  refetch: (options?: { keepData?: boolean }) => void;
}

export function useStoryData(tokenId: string | null | undefined): UseStoryDataResult {
  const gateway = usePersonGateway();
  const target = useMemo(() => ({ gateway, tokenId }), [gateway, tokenId]);
  const [result, setResult] = useState<{ target: typeof target; data: StoryDataResult } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State, not a ref: the effect re-runs on the value changing, and a `keepData`
  // refetch may change nothing else to re-render on.
  const [trigger, setTrigger] = useState(0);

  const refetch = useCallback((options?: { keepData?: boolean }) => {
    if (!options?.keepData) setResult(null);
    setError(null);
    setTrigger((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!gateway || !tokenId || !hasToken(tokenId)) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const data = await gateway.getCompleteStory(tokenId, STORY_PAGE_SIZE, () => cancelled);
        if (!cancelled) {
          setResult({ target, data });
          setLoading(false);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(
            getFriendlyErrorMessage(
              err,
              defaultErrorTranslator as any,
              "Failed to fetch story data",
              { preferDetailsForUnknown: true },
            ),
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [gateway, tokenId, target, trigger]);

  return { data: result?.target === target ? result.data : null, loading, error, refetch };
}
