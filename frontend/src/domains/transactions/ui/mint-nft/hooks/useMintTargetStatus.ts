import { hasEndorsedVersion } from "../../../../../shared/model/versionView";
import { useCallback, useEffect, useMemo, useState } from "react";
import { UnsupportedProtocolError } from "@deepfamily/protocol-core";
import { sanitizeErrorForLogging } from "../../../../../shared/lib/errors";
interface UseMintTargetStatusArgs {
  isOpen: boolean;
  address?: string | null;
  contract?: any;
  getVersionIdentitySuite?: (personHash: string, versionIndex: number) => Promise<number>;
  targetPersonHash: string;
  targetVersionIndex: number;
  hasValidTarget: boolean;
}

const defaultTargetStatus = {
  targetKey: "",
  isEndorsed: false,
  isCheckingStatus: false,
  selfSuiteId: null as number | null,
  identitySuiteError: null as "unverified" | "unsupportedSuite" | null,
};

export function useMintTargetStatus({
  isOpen,
  address,
  contract,
  getVersionIdentitySuite,
  targetPersonHash,
  targetVersionIndex,
  hasValidTarget,
}: UseMintTargetStatusArgs) {
  const [status, setStatus] = useState(defaultTargetStatus);
  const targetKey = hasValidTarget ? `${targetPersonHash.toLowerCase()}:${targetVersionIndex}` : "";

  const reset = useCallback(() => {
    setStatus(defaultTargetStatus);
  }, []);

  useEffect(() => {
    if (!isOpen || !hasValidTarget) {
      reset();
      return;
    }

    let cancelled = false;
    setStatus({ ...defaultTargetStatus, targetKey, isCheckingStatus: true });

    const loadStatus = async () => {
      if (
        !address ||
        !getVersionIdentitySuite ||
        !targetPersonHash ||
        !targetVersionIndex ||
        !contract
      ) {
        if (!cancelled) {
          setStatus({
            ...defaultTargetStatus,
            targetKey,
            identitySuiteError: "unverified",
          });
        }
        return;
      }

      try {
        const [selfSuiteId, endorsement] = await Promise.all([
          getVersionIdentitySuite(targetPersonHash, targetVersionIndex),
          contract.endorsementOf(targetPersonHash, address),
        ]);
        if (cancelled) return;

        setStatus({
          targetKey,
          isEndorsed: hasEndorsedVersion(endorsement.versionIndex, targetVersionIndex),
          isCheckingStatus: false,
          selfSuiteId,
          identitySuiteError: null,
        });
      } catch (error) {
        console.error("Failed to check status:", sanitizeErrorForLogging(error));
        if (!cancelled) {
          setStatus({
            targetKey,
            isEndorsed: false,
            isCheckingStatus: false,
            selfSuiteId: null,
            identitySuiteError: error instanceof UnsupportedProtocolError && error.code === "UNSUPPORTED_IDENTITY_SUITE"
              ? "unsupportedSuite"
              : "unverified",
          });
        }
      }
    };

    loadStatus();
    return () => {
      cancelled = true;
    };
  }, [
    address,
    contract,
    getVersionIdentitySuite,
    hasValidTarget,
    isOpen,
    reset,
    targetPersonHash,
    targetVersionIndex,
    targetKey,
  ]);

  return useMemo(() => {
    const currentStatus = status.targetKey === targetKey ? status : defaultTargetStatus;
    return {
      ...currentStatus,
      reset,
    };
  }, [reset, status, targetKey]);
}
