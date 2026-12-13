import { TokenArtwork } from "../../../person";
import {
  TransactionSuccessSummary,
  type SuccessRow,
} from "../../../../shared/ui/TransactionSuccessSummary";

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
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
      <TokenArtwork tokenId={successResult.tokenId} />
      <div className="w-full min-w-0 space-y-3 sm:flex-1">
        <TransactionSuccessSummary
          t={t}
          title={t("mintNFT.successTitle", "NFT Minted Successfully")}
          description={t("mintNFT.successDesc", "Your NFT has been created on the blockchain")}
          rows={rows}
        />
        <a
          href={`/person/${successResult.tokenId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-medium text-primary underline"
        >
          {t("people.viewEncyclopedia", "View Encyclopedia")} #{successResult.tokenId}
        </a>
      </div>
    </div>
  );
}
