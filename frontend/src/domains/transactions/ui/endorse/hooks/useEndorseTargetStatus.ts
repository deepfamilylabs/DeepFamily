import { hasEndorsedVersion } from "../../../../../shared/model/versionView";
import { adjustCount } from "../../../../../shared/model/chainUint";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { VersionTokenRow } from "../../../../../shared/clients/personReadGateway";
import { parseVersionDetailsResult } from "../../../../../shared/model/personDetailParsers";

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
  currentEndorsementCount: 0 as number | string,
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
      const [details, endorsement] = await Promise.all([
        getVersionDetails(targetPersonHash, targetVersionIndex),
        address && contract ? contract.endorsementOf(targetPersonHash, address) : null,
      ]);
      if (!active || !details) return;
      const { version, endorsementCount } = parseVersionDetailsResult(details);
      const hasEndorsed = hasEndorsedVersion(endorsement?.versionIndex, targetVersionIndex);
      setLoaded({
        target,
        status: {
          currentEndorsementCount: endorsementCount,
          hasEndorsed,
          endorsedTokenId: hasEndorsed ? String(endorsement.tokenId) : "0",
          addedBy: version.addedBy ?? "",
          isTargetValidOnChain: true,
        },
      });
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
              adjustCount(current.status.currentEndorsementCount, options?.increment ? 1 : 0),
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
          currentEndorsementCount: adjustCount(current.status.currentEndorsementCount, -1),
        },
      };
    });
  }, [selectToken, target]);

  return { ...status, selectedToken, selectToken, markEndorsed, markCancelled, reset };
}
