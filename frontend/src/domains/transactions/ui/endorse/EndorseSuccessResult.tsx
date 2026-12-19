import { TransactionSuccessSummary, type SuccessRow } from "../../../../shared/ui/TransactionSuccessSummary";
import { formatUnits } from "ethers";
import { hasToken } from "../../../../shared/model/versionView";
import type { EndorseSuccessResultView } from "./model/endorseTypes";

type EndorseSuccessResultProps = {
  t: (key: string, fallback: string) => string;
  successResult: EndorseSuccessResultView;
  deepTokenDecimals: number;
  deepTokenSymbol: string;
};

export function EndorseSuccessResult({
  t,
  successResult,
  deepTokenDecimals,
  deepTokenSymbol,
}: EndorseSuccessResultProps) {
  const rows: SuccessRow[] = [
    { label: t("transaction.rowHash", "Hash"), value: successResult.personHash, mono: true },
    { label: t("transaction.rowVersion", "Version"), value: String(successResult.versionIndex) },
    {
      label: t("transaction.rowFee", "Fee"),
      value: `${successResult.endorsementFee} ${deepTokenSymbol}`,
    },
    {
      label: t("transaction.rowTransaction", "Transaction"),
      value: successResult.transactionHash,
      mono: true,
    },
  ];
  const event = successResult.events.PersonVersionEndorsed;
  if (hasToken(event?.tokenId)) {
    rows.push({ label: t("transaction.rowTokenId", "Token ID"), value: `#${event.tokenId}` });
  }
  if (successResult.feeRecipient && event?.recipientShare !== undefined) {
    rows.push({ label: t("endorse.actualRecipient", "Paid to"), value: successResult.feeRecipient, mono: true });
    rows.push({
      label: t("endorse.recipientAmount", "Recipient share"),
      value: `${formatUnits(event.recipientShare, deepTokenDecimals)} ${deepTokenSymbol}`,
    });
  }

  return (
    <TransactionSuccessSummary
      t={t}
      title={t("endorse.successTitle", "Endorsement Successful")}
      description={t("endorse.successDesc", "Your endorsement has been recorded on-chain")}
      rows={rows}
    />
  );
}
