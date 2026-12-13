import { TransactionStatusView } from "../../shared/TransactionStatusView";
import type { TransactionPhase } from "../../shared/transactionPhase";
import type { TimelineStep } from "../../../../../shared/ui/TransactionTimeline";
import { MintNFTSuccessResult } from "../MintNFTSuccessResult";
import type { ArchiveTransactionPreview } from "../../../services/archiveTransaction";
import type {
  MintNFTErrorResultView,
  MintNFTSuccessResultView,
  MintNFTT,
} from "../model/mintNftTypes";

export interface MintNftStatusPanelProps {
  t: MintNFTT;
  phase: TransactionPhase;
  timeline: TimelineStep[];
  transactionPreview: ArchiveTransactionPreview | null;
  successResult: MintNFTSuccessResultView | null;
  errorResult: MintNFTErrorResultView | null;
}

export function MintNftStatusPanel({
  t,
  phase,
  timeline,
  transactionPreview,
  successResult,
  errorResult,
}: MintNftStatusPanelProps) {
  return (
    <TransactionStatusView
      t={t}
      phase={phase}
      slots={{
        review: {
          preview: transactionPreview,
          description: t(
            "mintNFT.transactionPreviewDescription",
            "Review the public profile and the network fee for this mint before signing.",
          ),
        },
        timeline,
        done: successResult ? <MintNFTSuccessResult t={t} successResult={successResult} /> : null,
        failed: {
          title: errorResult?.transactionConfirmed
            ? errorResult.verificationFailure === "read"
              ? t("mintNFT.detailsReadFailedTitle", "Transaction Confirmed; Details Unavailable")
              : t("mintNFT.verificationMismatchTitle", "Transaction Confirmed; Data Verification Failed")
            : t("mintNFT.mintFailed", "NFT Minting Failed"),
          error: errorResult,
        },
      }}
    />
  );
}
