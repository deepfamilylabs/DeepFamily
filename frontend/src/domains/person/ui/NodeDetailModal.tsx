import React from "react";
import { User } from "lucide-react";
import { useTranslation } from "react-i18next";
import { type NodeData, type PinChange, isMinted } from "../../../shared/model";
import { useNavigate } from "react-router-dom";
import {
  ModalSectionHeading,
  ResponsiveModalFrame,
  useResponsiveModalMode,
  useToast,
} from "../../../shared/ui";
import { useEndorseModal } from "./EndorseModalProvider";
import { NodeDetailVersionTokens } from "./NodeDetailVersionTokens";
import { useNftStoryAccess } from "../queries/useNftStoryAccess";
import {
  NodeDetailHeaderActions,
  NodeDetailHashRows,
  NodeDetailNftSection,
  NodeDetailTrustedEndorsersSection,
} from "./NodeDetailModalSections";

import type { TrustedEndorserAccess } from "../model/trustedEndorserTypes";

interface NodeDetailModalProps {
  open: boolean;
  onClose: () => void;
  nodeData?: NodeData | null;
  fallback: { hash: string; versionIndex?: number };
  loading?: boolean;
  error?: string | null;
  getOwnerOf?: (tokenId: string) => Promise<string | null | undefined>;
  trustedEndorserAccess?: TrustedEndorserAccess;
  onPinConfirmed?: (change: PinChange) => Promise<void>;
}

export default function NodeDetailModal({
  open,
  onClose,
  nodeData,
  fallback,
  loading,
  error,
  getOwnerOf,
  trustedEndorserAccess,
  onPinConfirmed,
}: NodeDetailModalProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const storyAccess = useNftStoryAccess(open ? nodeData?.tokenId : null);
  // Track close origin to coordinate with history state
  const pushedRef = React.useRef(false);
  const closedBySelfRef = React.useRef(false);
  const closedByPopRef = React.useRef(false);
  const copyText = React.useCallback(async (text: string) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }, []);
  const [entered, setEntered] = React.useState(false);
  const isDesktop = useResponsiveModalMode();
  const navigate = useNavigate();
  const { openEndorse } = useEndorseModal();
  const [ownerLookup, setOwnerLookup] = React.useState<{ tokenId: string; owner?: string }>();
  const tokenId = nodeData?.tokenId;
  const owner = storyAccess.owner ?? (ownerLookup?.tokenId === tokenId ? ownerLookup?.owner : undefined) ?? nodeData?.owner;
  const [endorsementCount, setEndorsementCount] = React.useState<number>(
    nodeData?.endorsementCount ?? 0,
  );
  const handleClose = React.useCallback(() => {
    closedBySelfRef.current = true;
    onClose();
  }, [onClose]);

  // Push a history state on open so mobile back closes modal first
  React.useEffect(() => {
    if (!open) return;
    try {
      window.history.pushState({ __dfNodeDetailModal: true }, "");
      pushedRef.current = true;
    } catch {}
    const onPop = () => {
      // Back pressed: close modal without adding another back
      closedByPopRef.current = true;
      onClose();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // If user closed via modal (click overlay/drag/Escape/button) and we pushed a state,
      // consume the extra history entry so URL stays at the same route.
      if (pushedRef.current && closedBySelfRef.current && !closedByPopRef.current) {
        try {
          window.history.back();
        } catch {}
      }
      pushedRef.current = false;
      closedBySelfRef.current = false;
      closedByPopRef.current = false;
    };
  }, [open, onClose]);
  // Enter animation
  React.useEffect(() => {
    if (open) {
      requestAnimationFrame(() => setEntered(true));
    } else {
      setEntered(false);
    }
  }, [open]);
  React.useEffect(() => {
    setEndorsementCount(nodeData?.endorsementCount ?? 0);
  }, [nodeData?.endorsementCount, nodeData?.personHash, nodeData?.versionIndex]);
  React.useEffect(() => {
    if (!open || !tokenId || tokenId === "0" || !getOwnerOf) return;
    let cancelled = false;
    setOwnerLookup(undefined);
    void getOwnerOf(tokenId).then((address) => {
      if (!cancelled) setOwnerLookup({ tokenId, owner: address || undefined });
    }, () => {});
    return () => {
      cancelled = true;
    };
  }, [open, tokenId, getOwnerOf]);
  if (!open) return null;

  const hasNFT = isMinted(nodeData);

  const onCopy = async (text: string) => {
    const ok = await copyText(text);
    if (ok) {
      toast.success(t("search.copied"));
    } else {
      toast.error(t("search.copyFailed"));
    }
  };

  const openMint = () => {
    const params = new URLSearchParams();
    if (nodeData?.personHash) params.set("hash", nodeData.personHash);
    if (nodeData?.versionIndex) params.set("vi", nodeData.versionIndex.toString());
    window.open(`/create?tab=mint-nft&${params.toString()}`, "_blank", "noopener,noreferrer");
  };

  const openPerson = () => {
    if (!nodeData?.tokenId) return;
    window.open(`/person/${nodeData.tokenId}`, "_blank", "noopener,noreferrer");
  };

  const openEditor = () => {
    if (!nodeData?.tokenId || !storyAccess.canEdit) return;
    window.open(`/editor/${nodeData.tokenId}`, "_blank", "noopener,noreferrer");
  };

  // Minted status is metadata about the record, so it sits with the name and
  // version rather than among the toolbar actions.
  const submissionLabel = nodeData?.pinnedTokenId && nodeData.pinnedTokenId !== "0"
    ? t("familyTree.nodeDetail.pinnedSubmission", "Pinned NFT")
    : t("familyTree.nodeDetail.latestSubmission", "Latest submission");
  const summaryParts = [
    nodeData?.nickname || nodeData?.fullName,
    nodeData?.versionIndex !== undefined
      ? `${t("familyTree.nodeDetail.versionLabel", "Version")} ${nodeData.versionIndex}`
      : undefined,
    hasNFT && nodeData?.tokenId
      ? `${submissionLabel} #${nodeData.tokenId}`
      : undefined,
  ].filter(Boolean);
  const personSummary = summaryParts.length ? summaryParts.join(" · ") : undefined;

  const headerActions = (
    <NodeDetailHeaderActions
      t={t}
      nodeData={nodeData}
      hasNFT={hasNFT}
      canEditStory={storyAccess.canEdit}
      endorsementCount={endorsementCount}
      onOpenEndorse={() => {
        if (!nodeData?.personHash || nodeData.versionIndex === undefined) return;
        openEndorse({
          personHash: nodeData.personHash,
          versionIndex: Number(nodeData.versionIndex),
          fullName: nodeData.fullName,
          endorsementCount,
        });
      }}
      onOpenMint={openMint}
      onOpenPerson={openPerson}
      onOpenEditor={openEditor}
    />
  );

  return (
    <ResponsiveModalFrame
      isOpen={open}
      onClose={handleClose}
      isDesktop={isDesktop}
      ariaLabel={t("familyTree.personVersionDetail.title")}
      icon={<User className="w-[18px] h-[18px]" strokeWidth={1.75} />}
      title={t("familyTree.personVersionDetail.title")}
      description={personSummary}
      toolbar={headerActions}
      entered={entered}
      closeLabel={t("common.close", "Close")}
    >
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain overflow-x-hidden scroll-smooth text-[13px] text-ink touch-pan-y">
        <div className="p-5 space-y-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="space-y-2.5">
            <ModalSectionHeading>
              {t("familyTree.nodeDetail.onChainRecord", "On-chain record")}
            </ModalSectionHeading>
            <NodeDetailHashRows
              t={t}
              nodeData={nodeData}
              fallback={fallback}
              onCopy={onCopy}
            />
          </div>
          <NodeDetailNftSection t={t} nodeData={nodeData} owner={owner} onCopy={onCopy} />
          {hasNFT && nodeData?.tokenId ? (
            <NodeDetailVersionTokens
              key={`${nodeData.personHash}:${nodeData.versionIndex}`}
              personHash={nodeData.personHash}
              versionIndex={nodeData.versionIndex}
              latestTokenId={nodeData.latestTokenId ?? nodeData.tokenId}
              pinnedTokenId={nodeData.pinnedTokenId ?? "0"}
              onPinConfirmed={onPinConfirmed}
              endorsementCount={endorsementCount}
            />
          ) : null}
          <NodeDetailTrustedEndorsersSection
            t={t}
            nodeData={nodeData}
            access={trustedEndorserAccess}
            managerResolving={Boolean(loading)}
            onCopy={onCopy}
          />
        </div>
        {/* Bottom spacer to ensure last row (e.g., URI) is visible above rounded edge / safe area */}
        <div className="h-4 sm:h-2" />
        {loading && (
          <div className="text-center text-xs text-ink-muted py-2">
            {t("familyTree.nodeDetail.loading")}
          </div>
        )}
        {error && <div className="text-center text-xs text-danger py-2">{error}</div>}
      </div>
    </ResponsiveModalFrame>
  );
}
