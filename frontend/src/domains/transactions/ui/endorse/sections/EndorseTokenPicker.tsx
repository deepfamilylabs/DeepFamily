import { endorsementTarget } from "../../../../../shared/model/versionView";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useWallet } from "../../../../wallet";
import { TokenThumbnail, useVersionTokens, VersionTokenPagination } from "../../../../person";
import type { VersionTokenRow } from "../../../../../shared/clients/personReadGateway";
import type { ContractReceipt } from "../../../../../shared/clients/transactionTypes";
import { MODAL_CARD } from "../../../../../shared/ui";

import { useCancelEndorsement } from "../hooks/useCancelEndorsement";

interface EndorseTokenPickerProps {
  personHash: string;
  versionIndex: number;
  addedBy: string;
  selectedToken: VersionTokenRow | null;
  selectToken: (token: VersionTokenRow | null) => void;
  hasEndorsed: boolean;
  endorsedTokenId: string;
  onCancelled: (receipt: ContractReceipt) => void;
  disabled?: boolean;
}

export function EndorseTokenPicker({
  personHash,
  versionIndex,
  addedBy,
  selectedToken,
  selectToken,
  hasEndorsed,
  endorsedTokenId,
  onCancelled,
  disabled,
}: EndorseTokenPickerProps) {
  const { t } = useTranslation();
  const id = useId();
  const { address } = useWallet();
  const tokens = useVersionTokens(hasEndorsed ? null : personHash, versionIndex);
  const rows = tokens.page?.rows ?? [];
  const choices =
    selectedToken && !rows.some(({ tokenId }) => tokenId === selectedToken.tokenId)
      ? [selectedToken, ...rows]
      : rows;
  const recipient = selectedToken?.owner ?? addedBy;
  const selectedButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedButton.current?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [selectedToken?.tokenId, tokens.offset]);

  if (hasEndorsed) {
    const target = endorsementTarget(endorsedTokenId);
    return (
      <div className={`${MODAL_CARD} space-y-3 p-4`}>
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
          {target.kind === "nft" && (
            <TokenThumbnail tokenId={endorsedTokenId} className="size-16" />
          )}
          {t("endorse.currentChoice", "Current NFT choice")}{" "}
          {target.kind === "contributor" ? (
            t("endorse.payContributor", "Version contributor")
          ) : (
            <a
              className="text-primary underline"
              href={`/person/${endorsedTokenId}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              NFT #{endorsedTokenId}
            </a>
          )}
        </div>
        <CancelEndorsement
          key={`${address}:${personHash}:${versionIndex}`}
          personHash={personHash}
          versionIndex={versionIndex}
          endorsedTokenId={endorsedTokenId}
          disabled={disabled}
          onCancelled={onCancelled}
        />
      </div>
    );
  }

  return (
    <div className={`${MODAL_CARD} space-y-3 p-4`}>
      <label id={id + "-label"} htmlFor={id} className="block text-sm font-semibold text-ink">
        {t("endorse.chooseNft", "Endorsement fee recipient")}
      </label>
      <select
        id={id}
        className="w-full rounded-lg border border-hairline bg-surface px-3 py-2 text-sm text-ink"
        value={selectedToken?.tokenId ?? "0"}
        onChange={(event) =>
          selectToken(choices.find((row) => row.tokenId === event.target.value) ?? null)
        }
        disabled={disabled}
      >
        <option value="0">{t("endorse.payContributor", "Version contributor")}</option>
        {choices.map(({ tokenId }) => (
          <option key={tokenId} value={tokenId}>
            NFT #{tokenId}
          </option>
        ))}
      </select>
      {choices.length > 0 && (
        <div
          role="group"
          aria-labelledby={id + "-label"}
          className="flex gap-2 overflow-x-auto p-1"
        >
          {choices.map((token) => {
            const selected = token.tokenId === selectedToken?.tokenId;
            return (
              <button
                key={token.tokenId}
                ref={selected ? selectedButton : undefined}
                type="button"
                aria-pressed={selected}
                aria-label={`NFT #${token.tokenId}`}
                disabled={disabled}
                onClick={() => selectToken(token)}
                className={`flex w-20 shrink-0 flex-col items-center gap-1 rounded-lg border p-1.5 text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 ${
                  selected
                    ? "border-primary bg-primary/10 font-semibold text-ink ring-1 ring-primary"
                    : "border-hairline text-ink-muted hover:border-primary/60"
                }`}
              >
                <TokenThumbnail tokenId={token.tokenId} hasAvatar={token.profileUnavailable ? false : token.hasAvatar} className="size-16" />
                <span className="max-w-full truncate">#{token.tokenId}</span>
              </button>
            );
          })}
        </div>
      )}
      {tokens.loading ? (
        <p role="status" className="text-xs text-ink-muted">
          {t("familyTree.nodeDetail.loading")}
        </p>
      ) : null}
      {tokens.error ? (
        <button type="button" onClick={tokens.reload} className="text-xs text-primary underline">
          {t("endorse.retryNftList", "Retry loading NFTs")}
        </button>
      ) : null}
      <VersionTokenPagination
        hasPrevious={tokens.offset > 0}
        hasNext={Boolean(tokens.page?.hasMore)}
        previous={tokens.previous}
        next={tokens.next}
      />
      {recipient ? <p className="break-all font-mono text-xs text-ink">{recipient}</p> : null}
      {selectedToken ? (
        <div className="space-y-1 text-xs text-ink-muted">
          <p>
            {t(
              "endorse.ownerAtExecution",
              "The fee goes to the NFT holder when the transaction executes.",
            )}
          </p>
          <a
            className="text-primary underline"
            href={`/person/${selectedToken.tokenId}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("people.viewEncyclopedia", "View Encyclopedia")} #{selectedToken.tokenId}
          </a>
        </div>
      ) : null}
    </div>
  );
}

function CancelEndorsement({
  personHash,
  versionIndex,
  endorsedTokenId,
  disabled,
  onCancelled,
}: Pick<
  EndorseTokenPickerProps,
  "personHash" | "versionIndex" | "endorsedTokenId" | "disabled" | "onCancelled"
>) {
  const { t } = useTranslation();
  const { busy, canCancel, cancel, error } = useCancelEndorsement(
    personHash,
    versionIndex,
    endorsedTokenId,
    onCancelled,
  );
  return (
    <div className="space-y-2">
      <p className="text-xs text-ink-muted">
        {t(
          "endorse.cancelEligibility",
          "Cancelling can interrupt claims that rely on this endorsement. You can endorse again after confirmation.",
        )}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error.message}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() => void cancel()}
        disabled={disabled || busy || !canCancel}
        className="rounded-lg border border-hairline px-3 py-2 text-sm font-medium text-ink disabled:opacity-50"
      >
        {busy
          ? t("transaction.submitted", "Transaction submitted...")
          : t("endorse.cancelOnChain", "Cancel endorsement")}
      </button>
    </div>
  );
}
