import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MODAL_CARD, ModalSectionHeading } from "../../../shared/ui";
import { useVersionTokens } from "../queries/useVersionTokens";
import { VersionTokenPagination } from "./VersionTokenPagination";

export function NodeDetailVersionTokens({
  personHash,
  versionIndex,
  latestTokenId,
  endorsementCount,
}: {
  personHash: string;
  versionIndex: number;
  latestTokenId: string;
  endorsementCount: number;
}) {
  const { t } = useTranslation();
  const [sortByCount, setSortByCount] = useState(false);
  const tokens = useVersionTokens(personHash, versionIndex, `${latestTokenId}:${endorsementCount}`);
  const rows = tokens.page?.rows ?? [];
  const displayed = sortByCount
    ? [...rows].sort((left, right) => {
        if (left.cumulativeEndorsementCount === right.cumulativeEndorsementCount) return 0;
        return left.cumulativeEndorsementCount > right.cumulativeEndorsementCount ? -1 : 1;
      })
    : rows;

  return (
    <div className="space-y-2.5">
      <ModalSectionHeading>
        {t("familyTree.nodeDetail.versionNfts", "NFTs for this version")}
      </ModalSectionHeading>
      {tokens.loading ? (
        <p role="status" className="text-xs text-ink-muted">
          {t("familyTree.nodeDetail.loading")}
        </p>
      ) : null}
      {tokens.error ? (
        <button type="button" onClick={tokens.reload} className="text-sm text-primary underline">
          {t("endorse.retryNftList", "Retry loading NFTs")}
        </button>
      ) : null}
      {displayed.length > 0 ? (
        <>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={sortByCount}
              onChange={(event) => setSortByCount(event.target.checked)}
            />
            {t("familyTree.nodeDetail.sortThisNFTPage", "Sort this page by cumulative endorsements")}
          </label>
          <ul className={`${MODAL_CARD} divide-y divide-hairline`}>
            {displayed.map((token) => (
              <li key={token.tokenId} className="space-y-1 px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-2">
                  <a
                    className="font-medium text-primary underline"
                    href={`/person/${token.tokenId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    NFT #{token.tokenId}
                  </a>
                  {token.tokenId === latestTokenId ? (
                    <span className="text-xs text-ink-muted">
                      {t("familyTree.nodeDetail.latestSubmission", "Latest submission")}
                    </span>
                  ) : null}
                  <span className="ml-auto text-xs text-ink-muted">
                    {t("familyTree.nodeDetail.cumulativeEndorsements", "Cumulative endorsements")}{" "}
                    {token.cumulativeEndorsementCount.toString()}
                  </span>
                </div>
                <p className="break-all font-mono text-xs text-ink-muted">
                  {t("familyTree.nodeDetail.owner", "Owner")} {token.owner}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <VersionTokenPagination
        hasPrevious={tokens.offset > 0}
        hasNext={Boolean(tokens.page?.hasMore)}
        previous={tokens.previous}
        next={tokens.next}
      />
    </div>
  );
}
