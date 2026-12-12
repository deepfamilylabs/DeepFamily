import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MODAL_CARD, ModalSectionHeading } from "../../../shared/ui";
import type { PinChange } from "../../../shared/model";
import { usePinnedToken } from "../queries/usePinnedToken";
import { useVersionTokens } from "../queries/useVersionTokens";
import { VersionTokenPagination } from "./VersionTokenPagination";

export function NodeDetailVersionTokens({
  personHash,
  versionIndex,
  latestTokenId,
  pinnedTokenId,
  onPinConfirmed,
  endorsementCount,
}: {
  personHash: string;
  versionIndex: number;
  latestTokenId: string;
  pinnedTokenId: string;
  onPinConfirmed?: (change: PinChange) => Promise<void>;
  endorsementCount: number;
}) {
  const { t } = useTranslation();
  const [sortByCount, setSortByCount] = useState(false);
  const tokens = useVersionTokens(personHash, versionIndex, `${latestTokenId}:${endorsementCount}`);
  const pin = usePinnedToken(personHash, versionIndex, onPinConfirmed);
  const canPin = Boolean(onPinConfirmed && pin.connected && pin.correctChain);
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
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium text-ink">
          {pinnedTokenId === "0"
            ? t("familyTree.nodeDetail.followingLatest", { id: latestTokenId })
            : t("familyTree.nodeDetail.pinnedForMe", { id: pinnedTokenId })}
        </span>
        {canPin && pinnedTokenId !== "0" ? (
          <button
            type="button"
            disabled={pin.busy}
            onClick={() => void pin.setPin("0")}
            className="text-primary underline disabled:opacity-50"
          >
            {t("familyTree.nodeDetail.clearPin")}
          </button>
        ) : null}
      </div>
      <p className="text-xs text-ink-muted">
        {!pin.connected ? t("familyTree.nodeDetail.connectToPin") : !pin.correctChain
          ? t("familyTree.nodeDetail.switchToPin") : t("familyTree.nodeDetail.pinNotice")}
      </p>
      {pin.busy ? <p role="status" className="text-sm text-ink">{t("familyTree.nodeDetail.savingPin")}</p> : null}
      {pin.error ? <p role="alert" className="text-sm text-danger">{pin.error}</p> : null}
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
                  {token.tokenId === pinnedTokenId ? (
                    <span className="text-xs font-medium text-primary">
                      {t("familyTree.nodeDetail.pinnedSubmission")}
                    </span>
                  ) : canPin ? (
                    <button
                      type="button"
                      disabled={pin.busy}
                      aria-label={t("familyTree.nodeDetail.pinNftLabel", { id: token.tokenId })}
                      className="rounded-md border border-hairline px-2.5 py-1 text-xs font-medium text-primary hover:bg-surface disabled:opacity-50"
                      onClick={() => void pin.setPin(token.tokenId)}
                    >
                      {t("familyTree.nodeDetail.pinNft")}
                    </button>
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
