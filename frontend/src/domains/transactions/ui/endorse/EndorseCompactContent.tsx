import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useWallet } from "../../../wallet";
import { useContractClient } from "../../hooks/useContractClient";
import { trackedTransactionHash } from "../../model/txStatus";
import { resolveTransactionPhase } from "../shared/transactionPhase";
import { useTransactionCenterEntry } from "../shared/useTransactionCenterEntry";
import { useEndorseFlow, type ExecuteEndorseFlowResult } from "./hooks/useEndorseFlow";
import { useEndorseFeeQuote } from "./hooks/useEndorseFeeQuote";
import { useEndorseTargetStatus } from "./hooks/useEndorseTargetStatus";
import { EndorseTokenPicker } from "./sections/EndorseTokenPicker";
import { EndorseFeePanel } from "./sections/EndorseFeePanel";
import { EndorseSuccessResult } from "./EndorseSuccessResult";
import { settleEndorsement } from "./model/endorseSettlement";
import { buildEndorseSuccessResultView } from "./model/endorseResultView";
import { ModalShell } from "../../../../shared/ui/ModalShell";
import { OVERLAY_Z_INDEX } from "../../../../shared/ui/overlayLayers";
import type { ContractReceipt } from "../../../../shared/clients/transactionTypes";

export interface EndorseCompactModalProps {
  isOpen: boolean;
  onClose: () => void;
  personHash: string;
  versionIndex: number;
  versionData?: { fullName?: string; endorsementCount?: number };
  onSuccess?: (receipt?: ContractReceipt | null) => void;
  onCancelled?: (receipt: ContractReceipt) => void;
}

export default function EndorseCompactModal({
  isOpen,
  onClose,
  personHash,
  versionIndex,
  versionData,
  onSuccess,
  onCancelled,
}: EndorseCompactModalProps) {
  const { t } = useTranslation();
  const { address } = useWallet();
  const { contract, readDeepFamilyContract, getVersionDetails } = useContractClient();
  const flow = useEndorseFlow();
  const resetFlow = flow.reset;
  const scope = useMemo(
    () => ({ isOpen, address, contract, personHash, versionIndex }),
    [isOpen, address, contract, personHash, versionIndex],
  );
  const runScope = useRef<typeof scope | null>(null);
  const handled = useRef<ExecuteEndorseFlowResult | null>(null);

  const hasValidTarget = /^0x[0-9a-fA-F]{64}$/.test(personHash) && versionIndex > 0;
  const target = useEndorseTargetStatus({
    isOpen,
    address,
    contract: readDeepFamilyContract ?? contract,
    getVersionDetails: getVersionDetails ?? undefined,
    targetPersonHash: personHash,
    targetVersionIndex: versionIndex,
    hasValidTarget,
  });
  const quote = useEndorseFeeQuote({ isOpen, address, contract });
  const { markEndorsed } = target;
  const { applySuccessResult } = quote;

  useEffect(() => {
    runScope.current = null;
    handled.current = null;
    resetFlow();
  }, [scope, resetFlow]);

  const status = runScope.current === scope ? flow.status : "idle";
  const result = runScope.current === scope ? flow.result : null;
  const error = runScope.current === scope ? flow.error : null;
  const success = result?.alreadyEndorsed === false ? result : null;
  const busy =
    status === "validating" ||
    status === "approving" ||
    status === "submitting" ||
    status === "confirming";
  const { captureSettlement } = useTransactionCenterEntry({
    kind: "endorse",
    label: t("endorse.quickTitle", "Endorse Version"),
    phase: resolveTransactionPhase({ successResult: success, errorResult: error, isBusy: busy }),
    transactionHash: runScope.current === scope ? trackedTransactionHash(flow.tracking) : undefined,
    error,
  });

  useEffect(() => {
    if (!result || handled.current === result) return;
    handled.current = result;
    if (result.alreadyEndorsed) {
      markEndorsed();
      return;
    }
    markEndorsed({ increment: true, tokenId: result.event?.tokenId });
    applySuccessResult(result);
    onSuccess?.(result.receipt);
  }, [result, markEndorsed, applySuccessResult, onSuccess]);

  const submit = () => {
    if (!address || !target.isTargetValidOnChain || target.hasEndorsed || busy) return;
    runScope.current = scope;
    const settle = captureSettlement({ newEntry: true });
    const run = flow.runOrThrow({
      personHash,
      versionIndex,
      tokenId: BigInt(target.selectedToken?.tokenId ?? 0),
      deepTokenAddress: quote.deepTokenAddress || undefined,
      quotedFee: quote.loaded ? quote.deepTokenFeeRaw : undefined,
      onFeeQuoteChange: quote.applyFeeQuote,
    });
    void settleEndorsement(run, settle, t);
  };

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      zIndex={OVERLAY_Z_INDEX.nestedModal}
      ariaLabel={t("endorse.quickTitle", "Endorse Version")}
      closeLabel={t("common.close", "Close")}
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold text-ink">
            {t("endorse.quickTitle", "Endorse Version")}
          </h2>
          {versionData?.fullName ? (
            <p className="font-medium text-ink">{versionData.fullName}</p>
          ) : null}
          <p className="break-all font-mono text-xs text-ink-muted">{personHash}</p>
          <p className="text-sm text-ink-muted">
            {t("familyTree.nodeDetail.versionLabel", "Version")} {versionIndex} ·{" "}
            {t("search.endorsementQuery.endorsementCount", "Endorsements")}{" "}
            {target.isTargetValidOnChain
              ? target.currentEndorsementCount
              : (versionData?.endorsementCount ?? "—")}
          </p>
        </div>
        {success ? (
          <EndorseSuccessResult
            t={t}
            successResult={buildEndorseSuccessResultView({
              result: success,
              personHash,
              versionIndex,
              endorser: address ?? undefined,
            })}
            deepTokenDecimals={success.decimals}
            deepTokenSymbol={success.symbol}
          />
        ) : (
          <>
            {isOpen && target.isTargetValidOnChain ? (
              <EndorseTokenPicker
                personHash={personHash}
                versionIndex={versionIndex}
                addedBy={target.addedBy}
                selectedToken={target.selectedToken}
                selectToken={target.selectToken}
                hasEndorsed={target.hasEndorsed}
                endorsedTokenId={target.endorsedTokenId}
                disabled={busy}
                onCancelled={(receipt) => {
                  target.markCancelled();
                  resetFlow();
                  onCancelled?.(receipt);
                }}
              />
            ) : null}
            {quote.loaded && !target.hasEndorsed ? (
              <EndorseFeePanel
                t={t}
                deepTokenFee={quote.deepTokenFee}
                userDeepBalance={quote.userDeepBalance}
                canAffordEndorsement={quote.canAffordEndorsement}
                hasEndorsed={target.hasEndorsed}
                paysNftHolder={Boolean(target.selectedToken)}
                protocolFeeBps={quote.protocolFeeBps}
              />
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error.message}
              </p>
            ) : null}
            {busy && flow.stepMessage ? (
              <p role="status" className="text-sm text-ink-muted">
                {flow.stepMessage}
              </p>
            ) : null}
            {!target.hasEndorsed ? (
              <button
                type="button"
                onClick={submit}
                disabled={
                  !address || !target.isTargetValidOnChain || !quote.canAffordEndorsement || busy
                }
                className="w-full rounded-lg bg-primary px-4 py-2.5 font-semibold text-white disabled:opacity-50"
              >
                {t("endorse.endorse", "Endorse")}
              </button>
            ) : null}
          </>
        )}
      </div>
    </ModalShell>
  );
}
