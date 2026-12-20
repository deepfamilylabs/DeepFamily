import { useCallback, useEffect, useMemo, useState } from "react";
import { ethers } from "ethers";
import { QueryCache } from "../../../../../shared/cache/QueryCache";
import { createSnapshotReader, lostBlock } from "../../../../../shared/clients/readSnapshot";
import { createDeepTokenContract } from "../../../../../shared/clients/contractFactory";
import type { EndorseFeeQuote, ExecuteEndorseFlowResult } from "../model/endorseTypes";

interface UseEndorseFeeQuoteArgs {
  isOpen: boolean;
  address?: string | null;
  contract?: any;
}

const defaultFeeQuote = {
  loaded: false,
  failed: false,
  deepTokenFee: "—",
  deepTokenFeeRaw: 0n,
  userDeepBalance: "—",
  userDeepBalanceRaw: 0n,
  deepTokenAddress: "",
  deepTokenDecimals: 18,
  deepTokenSymbol: "DEEP",
  protocolFeeBps: 0,
};

export function useEndorseFeeQuote({ isOpen, address, contract }: UseEndorseFeeQuoteArgs) {
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const scope = useMemo(
    () => ({ address, contract, isOpen, attempt }),
    [address, contract, isOpen, attempt],
  );
  const [quote, setQuote] = useState({ ...defaultFeeQuote, scope });
  const visibleQuote = quote.scope === scope ? quote : defaultFeeQuote;

  useEffect(() => {
    const { address, contract, isOpen } = scope;
    if (!isOpen || !address || !contract?.runner) return;
    let cancelled = false;

    const loadFeeQuote = async () => {
      try {
        const snapshots = createSnapshotReader(contract, new QueryCache(), address);
        const { deepTokenAddress, fee, decimalsRaw, balance, protocolFeeBps, symbol } =
          await snapshots.run(async ({ call, callContract }) => {
            const deepTokenAddress = await call("deepFamilyToken");
            const token = createDeepTokenContract(deepTokenAddress, contract.runner);
            const [fee, decimalsRaw, balance, protocolFeeBps, symbol] = await Promise.all([
              callContract(token, "recentReward"),
              callContract(token, "decimals"),
              callContract(token, "balanceOf", address),
              call("protocolEndorsementFeeBps"),
              callContract(token, "symbol").catch((error) => {
                if (lostBlock(error)) throw error;
                return "DEEP";
              }),
            ]);
            return { deepTokenAddress, fee, decimalsRaw, balance, protocolFeeBps, symbol };
          });
        const decimals = Number(decimalsRaw);

        if (cancelled) return;
        setQuote({
          scope,
          loaded: true,
          failed: false,
          deepTokenFee: ethers.formatUnits(fee, decimals),
          deepTokenFeeRaw: BigInt(fee),
          userDeepBalance: ethers.formatUnits(balance, decimals),
          userDeepBalanceRaw: BigInt(balance),
          deepTokenAddress,
          deepTokenDecimals: decimals,
          deepTokenSymbol: symbol || "DEEP",
          protocolFeeBps: Number(protocolFeeBps),
        });
      } catch {
        if (!cancelled) setQuote({ ...defaultFeeQuote, scope, failed: true });
      }
    };

    loadFeeQuote();
    return () => {
      cancelled = true;
    };
  }, [scope]);

  /** The fee the submission actually read, so the panel stops showing a stale one. */
  const applyFeeQuote = useCallback(
    (next: EndorseFeeQuote) => {
      setQuote((current) => {
        if (current.scope !== scope || !current.loaded) return current;
        return {
          ...current,
          deepTokenFee: next.feeFormatted,
          deepTokenFeeRaw: next.fee,
          deepTokenDecimals: next.decimals,
          deepTokenSymbol: next.symbol,
        };
      });
    },
    [scope],
  );

  const applySuccessResult = useCallback(
    (result: Extract<ExecuteEndorseFlowResult, { alreadyEndorsed: false }>) => {
      setQuote((current) => {
        if (current.scope !== scope || !current.loaded) return current;
        const recipientShare = address && result.event?.recipient?.toLowerCase() === address.toLowerCase()
          ? BigInt(result.event.recipientShare ?? 0)
          : 0n;
        const protocolShare = address && result.event?.protocolRecipient?.toLowerCase() === address.toLowerCase()
          ? BigInt(result.event.protocolShare ?? 0)
          : 0n;
        const nextBalance = result.balanceBefore - result.fee + recipientShare + protocolShare;
        return {
          ...current,
          deepTokenFee: result.feeFormatted,
          deepTokenFeeRaw: result.fee,
          deepTokenDecimals: result.decimals,
          deepTokenSymbol: result.symbol,
          userDeepBalance:
            nextBalance >= 0n
              ? ethers.formatUnits(nextBalance, result.decimals)
              : current.userDeepBalance,
          userDeepBalanceRaw: nextBalance >= 0n ? nextBalance : current.userDeepBalanceRaw,
        };
      });
    },
    [address, scope],
  );

  return useMemo(
    () => ({
      ...visibleQuote,
      canAffordEndorsement:
        visibleQuote.loaded && visibleQuote.userDeepBalanceRaw >= visibleQuote.deepTokenFeeRaw,
      connected: Boolean(address && contract?.runner),
      reload,
      applyFeeQuote,
      applySuccessResult,
    }),
    [address, contract, applyFeeQuote, applySuccessResult, reload, visibleQuote],
  );
}
