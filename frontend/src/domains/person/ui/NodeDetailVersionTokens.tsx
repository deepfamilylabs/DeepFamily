import { hasPin } from "../../../shared/model/versionView";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { NodeData } from "../../../shared/model";
import { MODAL_CARD } from "../../../shared/ui";
import type { usePinnedToken } from "../queries/usePinnedToken";
import { useVersionTokens } from "../queries/useVersionTokens";
import { TokenThumbnail } from "./TokenArtwork";
import { VersionTokenPagination } from "./VersionTokenPagination";

export function NodeDetailVersionTokens({
  nodeData,
  pin,
}: {
  nodeData: NodeData;
  pin: ReturnType<typeof usePinnedToken>;
}) {
  const { t } = useTranslation();
  const { personHash, versionIndex, latestTokenId, pinnedTokenId } = nodeData;
  const tokens = useVersionTokens(personHash, versionIndex, latestTokenId);
  const [choice, setChoice] = useState<string>();

  return (
    <div className={`${MODAL_CARD} space-y-2 p-3`}>
      {tokens.loading && (
        <p role="status" className="text-xs text-ink-muted">{t("familyTree.nodeDetail.loading")}</p>
      )}
      {tokens.error && (
        <button type="button" onClick={tokens.reload} className="text-sm text-primary underline">
          {t("endorse.retryNftList", "Retry loading NFTs")}
        </button>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {tokens.page?.rows.map(({ tokenId, hasAvatar, profileUnavailable }) => (
          <button
            key={tokenId}
            type="button"
            aria-label={`NFT #${tokenId}`}
            aria-pressed={tokenId === (choice ?? pinnedTokenId)}
            disabled={pin.busy}
            onClick={() => setChoice(tokenId)}
            className="flex items-center gap-2 rounded-lg border border-hairline px-2 py-1 text-xs tabular-nums hover:border-primary/60 aria-pressed:border-primary aria-pressed:bg-primary/10"
          >
            <TokenThumbnail tokenId={tokenId} hasAvatar={profileUnavailable ? false : hasAvatar} className="size-9" />
            #{tokenId}
          </button>
        ))}
      </div>
      <VersionTokenPagination
        hasPrevious={tokens.offset > 0}
        hasNext={Boolean(tokens.page?.hasMore)}
        previous={tokens.previous}
        next={tokens.next}
      />
      <p className="text-xs text-ink-muted">{t("familyTree.nodeDetail.pinNotice")}</p>
      <div className="flex flex-wrap items-center gap-3 empty:hidden">
        {choice && choice !== pinnedTokenId && (
          <button
            type="button"
            disabled={pin.busy}
            onClick={() => void pin.setPin(choice)}
            className="rounded-lg bg-primary px-3 py-2 font-medium text-white disabled:opacity-50"
          >
            {t("familyTree.nodeDetail.pinNftLabel", { id: choice })}
          </button>
        )}
        {hasPin(pinnedTokenId) && (
          <button
            type="button"
            disabled={pin.busy}
            onClick={() => void pin.setPin("0")}
            className="py-2 text-primary underline disabled:opacity-50"
          >
            {t("familyTree.nodeDetail.clearPin")}
          </button>
        )}
      </div>
      {pin.busy && <p role="status">{t("familyTree.nodeDetail.savingPin")}</p>}
      {pin.error && <p role="alert" className="text-danger">{pin.error}</p>}
    </div>
  );
}
