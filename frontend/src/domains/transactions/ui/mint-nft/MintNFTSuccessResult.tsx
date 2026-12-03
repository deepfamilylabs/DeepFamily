import { TransactionSuccessSummary, type SuccessRow } from "../../../../shared/ui/TransactionSuccessSummary";

type MintNFTSuccessResultProps = {
  t: (key: string, fallback: string) => string;
  successResult: {
    tokenId: string;
    personHash: string;
    versionIndex: number;
    transactionHash: string;
  };
};

export function MintNFTSuccessResult({ t, successResult }: MintNFTSuccessResultProps) {
  const rows: SuccessRow[] = [
    { label: t("transaction.rowTokenId", "Token ID"), value: `#${successResult.tokenId}` },
    { label: t("transaction.rowHash", "Hash"), value: successResult.personHash, mono: true },
    { label: t("transaction.rowVersion", "Version"), value: String(successResult.versionIndex) },
    {
      label: t("transaction.rowTransaction", "Transaction"),
      value: successResult.transactionHash,
      mono: true,
    },
  ];

  return (
    <div className="space-y-3">
      <TransactionSuccessSummary
        t={t}
        title={t("mintNFT.successTitle", "NFT Minted Successfully")}
        description={t("mintNFT.successDesc", "Your NFT has been created on the blockchain")}
        rows={rows}
      />
      <a href={`/person/${successResult.tokenId}`} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary underline">
        {t("people.viewEncyclopedia", "View Encyclopedia")} #{successResult.tokenId}
      </a>
    </div>
  );
}
