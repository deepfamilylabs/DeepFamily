import { useCallback, useEffect, useMemo, useState } from "react";
import type { VersionTokenRow } from "../../../../../shared/clients/personReadGateway";
import { parseVersionStruct } from "../../../../../shared/model/personDetailParsers";

interface UseEndorseTargetStatusArgs {
  isOpen: boolean;
  address?: string | null;
  contract?: any;
  getVersionDetails?: (personHash: string, versionIndex: number) => Promise<any>;
  targetPersonHash: string;
  targetVersionIndex: number;
  hasValidTarget: boolean;
}

const emptyStatus = {
  currentEndorsementCount: 0,
  hasEndorsed: false,
  endorsedTokenId: "0",
  addedBy: "",
  isTargetValidOnChain: false,
};

export function useEndorseTargetStatus({
  isOpen,
  address,
  contract,
  getVersionDetails,
  targetPersonHash,
  targetVersionIndex,
  hasValidTarget,
}: UseEndorseTargetStatusArgs) {
  const target = useMemo(
    () => ({
      isOpen,
      hasValidTarget,
      address,
      contract,
      getVersionDetails,
      targetPersonHash,
      targetVersionIndex,
    }),
    [
      isOpen,
      hasValidTarget,
      address,
      contract,
      getVersionDetails,
      targetPersonHash,
      targetVersionIndex,
    ],
  );
  const [loaded, setLoaded] = useState<{ target: typeof target; status: typeof emptyStatus }>();
  const [choice, setChoice] = useState<{ target: typeof target; token: VersionTokenRow | null }>();
  const status = loaded?.target === target ? loaded.status : emptyStatus;
  const selectedToken = choice?.target === target ? choice.token : null;

  useEffect(() => {
    const { address, contract, getVersionDetails, targetPersonHash, targetVersionIndex } = target;
    if (!target.isOpen || !target.hasValidTarget || !getVersionDetails) return;
    let active = true;

    const loadStatus = async () => {
      const [details, endorsedIndex] = await Promise.all([
        getVersionDetails(targetPersonHash, targetVersionIndex),
        address && contract ? contract.endorsedVersionIndex(targetPersonHash, address) : 0n,
      ]);
      if (!active || !details) return;
      const hasEndorsed = Number(endorsedIndex) === targetVersionIndex;
      const endorsedTokenId = hasEndorsed
        ? String((await contract.endorsedTokenId?.(targetPersonHash, address)) ?? 0)
        : "0";
      if (active) {
        setLoaded({
          target,
          status: {
            currentEndorsementCount: Number(details.endorsementCount ?? details[1] ?? 0),
            hasEndorsed,
            endorsedTokenId,
            addedBy: parseVersionStruct(details.version ?? details[0]).addedBy ?? "",
            isTargetValidOnChain: true,
          },
        });
      }
    };
    void loadStatus().catch(() => {
      if (active) setLoaded({ target, status: emptyStatus });
    });
    return () => {
      active = false;
    };
  }, [target]);

  const reset = useCallback(() => {
    setLoaded(undefined);
    setChoice(undefined);
  }, []);

  const selectToken = useCallback(
    (token: VersionTokenRow | null) => {
      setChoice({ target, token });
    },
    [target],
  );

  const markEndorsed = useCallback(
    (options?: { increment?: boolean; tokenId?: string }) => {
      setLoaded((current) => {
        if (current?.target !== target) return current;
        return {
          target,
          status: {
            ...current.status,
            hasEndorsed: true,
            endorsedTokenId: options?.tokenId ?? current.status.endorsedTokenId,
            currentEndorsementCount:
              current.status.currentEndorsementCount + (options?.increment ? 1 : 0),
          },
        };
      });
    },
    [target],
  );

  const markCancelled = useCallback(() => {
    selectToken(null);
    setLoaded((current) => {
      if (current?.target !== target) return current;
      return {
        target,
        status: {
          ...current.status,
          hasEndorsed: false,
          endorsedTokenId: "0",
          currentEndorsementCount: Math.max(0, current.status.currentEndorsementCount - 1),
        },
      };
    });
  }, [selectToken, target]);

  return { ...status, selectedToken, selectToken, markEndorsed, markCancelled, reset };
}
