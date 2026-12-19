import { hasPin } from "../../../shared/model/versionView";
import React from "react";
import type { TFunction } from "i18next";
import {
  BookOpen,
  Edit2,
  Image,
  Pin,
  Plus,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { ethers } from "ethers";
import {
  CopyIconButton,
  MODAL_CARD,
  MODAL_FIELD_SM,
  ModalSectionHeading,
} from "../../../shared/ui";
import {
  NodeData,
  type PinChange,
  nftLifeFacts,
  genderText as genderTextFn,
  formatUnixSeconds,
} from "../../../shared/model";
import { usePinnedToken } from "../queries/usePinnedToken";
import { NodeDetailVersionTokens } from "./NodeDetailVersionTokens";

type NodeDetailT = TFunction;

import type { TrustedEndorserAccess } from "../model/trustedEndorserTypes";

function SmartHash({ text }: { text?: string | null }) {
  if (!text || text === ethers.ZeroHash) return <span>-</span>;
  return <span className="block break-all">{text}</span>;
}

function SmartAddress({ text }: { text?: string | null }) {
  if (!text) return <span>-</span>;
  return <span className="block break-all">{text}</span>;
}

/**
 * One row of the on-chain record table: fixed label column, value, copy action.
 * Replaces the per-row rounded card with a coloured left rule and a tinted
 * shadow — six accent colours carried no meaning and made the list unscannable.
 */
function NodeDetailRow({
  label,
  value,
  copy,
  copyLabel,
  onCopy,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  copy?: string;
  copyLabel: string;
  onCopy: (text: string) => void;
}) {
  return (
    <div className="group flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-baseline sm:gap-4">
      <div className="w-full shrink-0 break-words text-xs text-ink-muted sm:w-44">{label}</div>
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <div className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed text-ink">
          {value}
        </div>
        {copy ? (
          <CopyIconButton
            label={copyLabel}
            onClick={() => onCopy(copy)}
            visibility="group-hover"
            size="sm"
          />
        ) : null}
      </div>
    </div>
  );
}

const TOOLBAR_BUTTON_BASE =
  "inline-flex h-[34px] shrink-0 items-center gap-1.5 px-3 rounded-lg text-[13px] font-semibold whitespace-nowrap transition-colors focus:outline-hidden focus:ring-3";
const TOOLBAR_BUTTON_VARIANT = {
  primary:
    "bg-primary text-white dark:text-orange-950 hover:bg-primary-hover focus:ring-primary/25",
  secondary:
    "border border-hairline-strong bg-surface text-ink hover:bg-surface-alt hover:border-primary focus:ring-primary/15",
} as const;

/**
 * One entry in a person detail modal toolbar (node detail and story modals).
 * Labels stay visible at every width — bare book/pencil/image glyphs were
 * ambiguous on touch, where `title` never shows.
 */
export function DetailToolbarButton({
  variant,
  icon: Icon,
  label,
  accessibleLabel,
  onClick,
  children,
}: {
  variant: keyof typeof TOOLBAR_BUTTON_VARIANT;
  icon: LucideIcon;
  label: string;
  accessibleLabel: string;
  onClick: () => void;
  children?: React.ReactNode;
}) {
  const isPrimary = variant === "primary";
  return (
    <button
      type="button"
      aria-label={accessibleLabel}
      title={accessibleLabel}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      className={`${TOOLBAR_BUTTON_BASE} ${TOOLBAR_BUTTON_VARIANT[variant]}`}
    >
      <Icon
        className={`w-[15px] h-[15px] ${isPrimary ? "" : "text-ink-muted"}`}
        strokeWidth={isPrimary ? 1.9 : 1.75}
        aria-hidden
      />
      <span>{label}</span>
      {children}
    </button>
  );
}

/**
 * Actions only — minted status lives in the modal description, not here.
 * Unminted: endorsing is the main path (and gates minting), so it leads.
 * Minted: reading the encyclopedia is what most viewers came for, so it leads
 * and the paid endorsement drops to a secondary action.
 */
export function NodeDetailHeaderActions({
  t,
  nodeData,
  hasNFT,
  canEditStory,
  endorsementCount,
  onOpenEndorse,
  onOpenMint,
  onOpenPerson,
  onOpenEditor,
}: {
  t: NodeDetailT;
  nodeData?: NodeData | null;
  hasNFT: boolean;
  canEditStory: boolean;
  endorsementCount: number | string;
  onOpenEndorse: () => void;
  onOpenMint: () => void;
  onOpenPerson: () => void;
  onOpenEditor: () => void;
}) {
  const hasVersion = Boolean(nodeData?.personHash) && nodeData?.versionIndex !== undefined;
  const showEncyclopedia = hasNFT && Boolean(nodeData?.tokenId);

  const endorseButton = hasVersion ? (
    <DetailToolbarButton
      variant={showEncyclopedia ? "secondary" : "primary"}
      icon={Star}
      label={t("endorse.endorse", "Endorse")}
      accessibleLabel={t("people.clickToEndorse", "Click to endorse this version")}
      onClick={onOpenEndorse}
    >
      <span className="font-mono opacity-80">{endorsementCount}</span>
    </DetailToolbarButton>
  ) : null;

  return (
    <>
      {showEncyclopedia && (
        <DetailToolbarButton
          variant="primary"
          icon={BookOpen}
          label={t("familyTree.nodeDetail.encyclopedia", "Encyclopedia")}
          accessibleLabel={t("people.viewEncyclopedia", "View Encyclopedia")}
          onClick={onOpenPerson}
        />
      )}
      {showEncyclopedia && canEditStory && (
          <DetailToolbarButton
            variant="secondary"
            icon={Edit2}
            label={t("familyTree.nodeDetail.editStory", "Edit Story")}
            accessibleLabel={t("familyTree.nodeDetail.editStory", "Edit Story")}
            onClick={onOpenEditor}
          />
      )}
      {endorseButton}
      {hasVersion && (
        <DetailToolbarButton
          variant="secondary"
          icon={Image}
          label={hasNFT ? t("familyTree.nodeDetail.mintAnother", "Mint another NFT") : t("actions.mintNFT", "Mint NFT")}
          accessibleLabel={hasNFT ? t("familyTree.nodeDetail.mintAnother", "Mint another NFT") : t("familyTree.nodeDetail.mintNFTTooltip", "Mint this person as an NFT")}
          onClick={onOpenMint}
        />
      )}
    </>
  );
}

export function NodeDetailHashRows({
  t,
  nodeData,
  fallback,
  onCopy,
}: {
  t: NodeDetailT;
  nodeData?: NodeData | null;
  fallback: { hash: string; versionIndex?: number };
  onCopy: (text: string) => void;
}) {
  const copyLabel = t("search.copy", "Copy");

  return (
    <div className={`${MODAL_CARD} divide-y divide-hairline overflow-hidden`}>
      <NodeDetailRow
        label={t("familyTree.nodeDetail.hash")}
        value={<SmartHash text={nodeData?.personHash || fallback.hash} />}
        copy={nodeData?.personHash || fallback.hash}
        copyLabel={copyLabel}
        onCopy={onCopy}
      />
      <NodeDetailRow
        label={t("familyTree.nodeDetail.version")}
        value={
          nodeData?.versionIndex !== undefined && Number(nodeData.versionIndex) > 0
            ? String(nodeData.versionIndex)
            : "-"
        }
        copyLabel={copyLabel}
        onCopy={onCopy}
      />
      <NodeDetailRow
        label={t("familyTree.nodeDetail.father")}
        value={<SmartHash text={nodeData?.fatherHash} />}
        copy={
          nodeData?.fatherHash && nodeData.fatherHash !== ethers.ZeroHash
            ? nodeData.fatherHash
            : undefined
        }
        copyLabel={copyLabel}
        onCopy={onCopy}
      />
      <NodeDetailRow
        label={t("familyTree.nodeDetail.fatherVersion")}
        value={
          nodeData && Number(nodeData.fatherVersionIndex) > 0
            ? String(nodeData.fatherVersionIndex)
            : "-"
        }
        copyLabel={copyLabel}
        onCopy={onCopy}
      />
      <NodeDetailRow
        label={t("familyTree.nodeDetail.mother")}
        value={<SmartHash text={nodeData?.motherHash} />}
        copy={
          nodeData?.motherHash && nodeData.motherHash !== ethers.ZeroHash
            ? nodeData.motherHash
            : undefined
        }
        copyLabel={copyLabel}
        onCopy={onCopy}
      />
      <NodeDetailRow
        label={t("familyTree.nodeDetail.motherVersion")}
        value={
          nodeData && Number(nodeData.motherVersionIndex) > 0
            ? String(nodeData.motherVersionIndex)
            : "-"
        }
        copyLabel={copyLabel}
        onCopy={onCopy}
      />
      <NodeDetailRow
        label={t("familyTree.nodeDetail.addedBy")}
        value={<SmartAddress text={nodeData?.addedBy} />}
        copy={nodeData?.addedBy}
        copyLabel={copyLabel}
        onCopy={onCopy}
      />
      <NodeDetailRow
        label={t("familyTree.nodeDetail.timestamp")}
        value={formatUnixSeconds(nodeData?.timestamp)}
        copyLabel={copyLabel}
        onCopy={onCopy}
      />
    </div>
  );
}

export function NodeDetailTrustedEndorsersSection({
  t,
  nodeData,
  access,
  onCopy,
  managerResolving,
}: {
  t: NodeDetailT;
  nodeData?: NodeData | null;
  access?: TrustedEndorserAccess;
  onCopy: (text: string) => void;
  /** True only while the manager lookup is still in flight. */
  managerResolving?: boolean;
}) {
  const [accounts, setAccounts] = React.useState<string[]>([]);
  const [input, setInput] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [pending, setPending] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const personHash = nodeData?.personHash;
  const versionIndex = Number(nodeData?.versionIndex || 0);
  const connected = access?.connectedAddress?.toLowerCase();
  const managerAddress = nodeData?.addedBy?.toLowerCase();
  const managerUnknown =
    Boolean(access && connected) && !managerAddress && Boolean(managerResolving);
  const canEdit = Boolean(access && connected && managerAddress && connected === managerAddress);

  const reload = React.useCallback(async () => {
    if (!access || !personHash || !versionIndex) return;
    setLoading(true);
    setError(null);
    try {
      setAccounts(await access.loadTrustedEndorsers(personHash, versionIndex));
    } catch {
      setError(t("familyTree.nodeDetail.trustedLoadFailed", "Failed to load recommended sources."));
    } finally {
      setLoading(false);
    }
  }, [access, personHash, t, versionIndex]);

  React.useEffect(() => {
    setAccounts([]);
    setInput("");
    setError(null);
    void reload();
  }, [reload]);

  if (!access || !personHash || !versionIndex) return null;

  const copyLabel = t("search.copy", "Copy");
  const normalizedInput = input.trim();
  const addAccount = async () => {
    if (!canEdit) return;
    if (!ethers.isAddress(normalizedInput)) {
      setError(t("familyTree.nodeDetail.invalidTrustedAddress", "Enter a valid account address."));
      return;
    }
    setPending("add");
    setError(null);
    try {
      await access.addTrustedEndorser(personHash, versionIndex, ethers.getAddress(normalizedInput));
      setInput("");
      await reload();
    } catch {
      setError(
        t("familyTree.nodeDetail.trustedUpdateFailed", "Failed to update recommended sources."),
      );
    } finally {
      setPending(null);
    }
  };

  const removeAccount = async (account: string) => {
    if (!canEdit) return;
    setPending(account.toLowerCase());
    setError(null);
    try {
      await access.removeTrustedEndorser(personHash, versionIndex, account);
      await reload();
    } catch {
      setError(
        t("familyTree.nodeDetail.trustedUpdateFailed", "Failed to update recommended sources."),
      );
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="space-y-2.5">
      <ModalSectionHeading>
        {t("familyTree.nodeDetail.trustedEndorsers", "Recommended Sources")}
      </ModalSectionHeading>
      <div className={`${MODAL_CARD} divide-y divide-hairline overflow-hidden`}>
        {loading ? (
          <div className="px-4 py-2.5 text-xs text-ink-muted">
            {t("familyTree.nodeDetail.trustedLoading", "Loading recommended sources...")}
          </div>
        ) : accounts.length === 0 ? (
          <div className="px-4 py-2.5 text-xs text-ink-muted">
            {t("familyTree.nodeDetail.trustedEmpty", "No recommended sources. Filtering is off.")}
          </div>
        ) : (
          accounts.map((account) => (
            <NodeDetailRow
              key={account.toLowerCase()}
              label={t("familyTree.nodeDetail.trustedAccount", "Recommended Account")}
              value={
                <div className="flex items-center gap-2">
                  <SmartAddress text={account} />
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => void removeAccount(account)}
                      disabled={pending === account.toLowerCase()}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-hairline text-ink-subtle transition-colors hover:border-danger/40 hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                      aria-label={t(
                        "familyTree.nodeDetail.removeTrusted",
                        "Remove recommended source",
                      )}
                      title={t("familyTree.nodeDetail.removeTrusted", "Remove recommended source")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              }
              copy={account}
              copyLabel={copyLabel}
              onCopy={onCopy}
            />
          ))
        )}
        {managerUnknown ? (
          <div className="flex items-center gap-2 px-4 py-2.5 text-xs text-ink-muted">
            <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-hairline-strong border-t-transparent" />
            {t("familyTree.nodeDetail.trustedCheckingPermission", "Checking edit permission…")}
          </div>
        ) : canEdit ? (
          <div className="flex items-center gap-2 px-4 py-2.5">
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={t("familyTree.nodeDetail.trustedAddressPlaceholder", "0x account")}
              aria-label={t(
                "familyTree.nodeDetail.trustedAddressLabel",
                "Recommended account address",
              )}
              className={`${MODAL_FIELD_SM} min-w-0 flex-1 font-mono`}
            />
            <button
              type="button"
              onClick={() => void addAccount()}
              disabled={pending === "add"}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-hairline-strong bg-surface px-3 text-xs font-semibold text-ink transition-colors hover:border-primary hover:bg-surface-alt disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {t("familyTree.nodeDetail.addTrusted", "Add")}
            </button>
          </div>
        ) : null}
      </div>
      {canEdit && accounts.length > 0 ? (
        <p className="text-xs text-ink-muted">
          {t("familyTree.nodeDetail.removeTrustedEligibility", "Removing a recommended source can pause claims that rely on it.")}
        </p>
      ) : null}
      {error ? <div className="text-xs text-danger">{error}</div> : null}
    </div>
  );
}

function NodeDetailStorySection({
  label,
  title,
  story,
}: {
  label: React.ReactNode;
  title?: string;
  story?: string;
}) {
  if (!story?.trim()) return null;

  return (
    <div className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:gap-4">
      <div className="w-full shrink-0 break-words text-xs text-ink-muted sm:w-44">{label}</div>
      <div className="min-w-0 flex-1 max-h-[200px] overflow-y-auto whitespace-pre-wrap wrap-break-word text-[13px] leading-relaxed text-ink">
        {title && <h4 className="mb-1.5 break-words font-semibold">{title}</h4>}
        {story}
      </div>
    </div>
  );
}

export function NodeDetailNftSection({
  t,
  nodeData,
  onPinConfirmed,
  onCopy,
}: {
  t: NodeDetailT;
  nodeData: NodeData;
  onPinConfirmed?: (change: PinChange) => Promise<void>;
  onCopy: (text: string) => void;
}) {
  const [choosing, setChoosing] = React.useState(false);
  const pin = usePinnedToken(nodeData.personHash, nodeData.versionIndex, onPinConfirmed);
  const canPin = onPinConfirmed && pin.connected && pin.correctChain;
  const pinned = hasPin(nodeData.pinnedTokenId);
  const { birth, death } = nftLifeFacts(nodeData, t("search.hashCalculator.genderOptions.unknown", "Unknown"));
  const copyLabel = t("search.copy", "Copy");

  return (
    <div className="space-y-2.5">
      <ModalSectionHeading aside={canPin && (
        <button
          type="button"
          aria-label={t("familyTree.nodeDetail.pinNft")}
          title={t("familyTree.nodeDetail.pinNft")}
          aria-expanded={choosing}
          disabled={pin.busy}
          onClick={() => setChoosing(!choosing)}
          className="grid size-8 place-items-center rounded-lg hover:bg-surface-muted hover:text-primary aria-expanded:text-primary"
        >
          <Pin aria-hidden size={16} className={pinned ? "fill-current text-primary" : ""} />
        </button>
      )}>
        {t("familyTree.nodeDetail.nft")}
      </ModalSectionHeading>
      {canPin && choosing && <NodeDetailVersionTokens nodeData={nodeData} pin={pin} />}
      <div className={`${MODAL_CARD} divide-y divide-hairline overflow-hidden`}>
        <NodeDetailRow
          label={t("familyTree.nodeDetail.tokenId")}
          value={nodeData.tokenId}
          copy={nodeData.tokenId}
          copyLabel={copyLabel}
          onCopy={onCopy}
        />
        {nodeData?.nickname && (
          <NodeDetailRow
            label={t("familyTree.nodeDetail.nickname")}
            value={<bdi>{nodeData.nickname}</bdi>}
            copyLabel={copyLabel}
            onCopy={onCopy}
          />
        )}
        {nodeData?.fullName && (
          <NodeDetailRow
            label={t("familyTree.nodeDetail.fullName")}
            value={nodeData.fullName}
            copyLabel={copyLabel}
            onCopy={onCopy}
          />
        )}
        {nodeData?.gender !== undefined && (
          <NodeDetailRow
            label={t("familyTree.nodeDetail.gender")}
            value={genderTextFn(nodeData.gender, t as any) || "-"}
            copyLabel={copyLabel}
            onCopy={onCopy}
          />
        )}
        {birth && (
          <NodeDetailRow
            label={t("familyTree.nodeDetail.birth")}
            value={birth}
            copyLabel={copyLabel}
            onCopy={onCopy}
          />
        )}
        {death && (
          <NodeDetailRow
            label={t("familyTree.nodeDetail.death")}
            value={death}
            copyLabel={copyLabel}
            onCopy={onCopy}
          />
        )}
        <NodeDetailStorySection
          label={t("familyTree.nodeDetail.nftPublicStory", "Public NFT Biography")}
          title={
            nodeData?.nftPublicStoryTitle?.trim()
              ? nodeData.nftPublicStoryTitle
              : t("recordTypes.biography", "Biography")
          }
          story={nodeData?.nftPublicStory}
        />
      </div>
    </div>
  );
}
