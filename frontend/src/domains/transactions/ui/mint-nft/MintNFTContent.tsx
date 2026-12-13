import { Image } from "lucide-react";
import { ResponsiveModalFrame } from "../../../../shared/ui";
import { useMintNftModalController } from "./hooks/useMintNftModalController";
import { assertPhaseHandled, type TransactionPhase } from "../shared/transactionPhase";
import { EndorseRequiredDialog } from "./sections/EndorseRequiredDialog";
import { MintConsentSection } from "./sections/MintConsentSection";
import { MintNftFooter } from "./sections/MintNftFooter";
import { MintNftStatusPanel } from "./sections/MintNftStatusPanel";
import { MintPersonProofSection } from "./sections/MintPersonProofSection";
import { MintSupplementForm } from "./sections/MintSupplementForm";
import { MintTargetSection } from "./sections/MintTargetSection";

import { MintDisclosureSection } from "./sections/MintDisclosureSection";
import { MintAvatarSection } from "./sections/MintAvatarSection";
import { MintNFTPreview } from "./sections/MintNFTPreview";
import { TransactionButton } from "../shared/TransactionButton";

export interface MintNFTModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (tokenId: string) => void;
  onGoEndorse?: (personHash: string, versionIndex: number) => void;
  initialPersonHash?: string;
  initialVersionIndex?: number;
}

export default function MintNFTModal(props: MintNFTModalProps) {
  const mint = useMintNftModalController(props);
  const { t, editor } = mint;
  const review = mint.statusPanel.transactionPreview;
  const standing = standingSections(mint.statusPanel.phase);

  return (
    <ResponsiveModalFrame
      {...mint.frame}
      accent="purple"
      ariaLabel="Mint NFT"
      icon={<Image className="w-[18px] h-[18px]" />}
      title={t("mintNFT.title", "Mint NFT")}
      description={t(
        "mintNFT.headerOnChainHint",
        "Unlock the record locally, then choose what to publish.",
      )}
    >
      <form
        id="mint-nft-form"
        onSubmit={mint.form.handleSubmit(mint.form.onSubmit)}
        className="flex-1 min-h-0 flex flex-col"
      >
        <div className="flex-1 overflow-y-auto overscroll-contain overflow-x-hidden min-h-0 touch-pan-y p-5 space-y-4">
          <MintNftStatusPanel t={t} {...mint.statusPanel} />
          {review?.publication && (
            <MintNFTPreview t={t} publication={review.publication} history={review.history} />
          )}

          <div
            className="space-y-4"
            hidden={standing === "none"}
            data-testid="transaction-form-sections"
          >
            <MintTargetSection t={t} {...mint.targetSection} />

            {/* Hidden with the wrapper rather than unmounted, so "Back to edit"
                after a failure finds the form as it was left. */}
            {standing !== "target" && (
              <>
                <fieldset
                  className="space-y-3 min-w-0"
                  hidden={editor.unlocked}
                  disabled={editor.unlocked || editor.pending}
                >
                  <MintPersonProofSection
                    key={editor.revision}
                    t={t}
                    {...mint.personProofSection}
                  />
                  {editor.error && (
                    <p role="alert" className="text-xs text-danger">
                      {editor.error}
                    </p>
                  )}
                  <TransactionButton
                    disabled={!editor.canUnlock}
                    variant="primary"
                    className="w-full"
                    onClick={editor.unlock}
                  >
                    {editor.pending
                      ? t("mintNFT.loadingHistory", "Reading disclosure history…")
                      : t("mintNFT.unlock", "Unlock record")}
                  </TransactionButton>
                </fieldset>
                {editor.unlocked && editor.personInfo && editor.history !== null && (
                  <>
                    <MintDisclosureSection
                      t={t}
                      identity={editor.personInfo}
                      mask={editor.mask}
                      allFilledMask={editor.allFilledMask}
                      history={editor.history}
                      setMask={editor.setMask}
                      onLock={editor.lock}
                    />
                    <MintAvatarSection t={t} {...mint.supplementForm} />
                    <MintSupplementForm t={t} {...mint.supplementForm} />
                    {editor.publication && (
                      <MintNFTPreview
                        t={t}
                        publication={editor.publication}
                        history={editor.history}
                      />
                    )}
                    <MintConsentSection t={t} {...mint.consentSection} />
                  </>
                )}
              </>
            )}
          </div>
        </div>

        <MintNftFooter t={t} {...mint.footer} />
      </form>

      <EndorseRequiredDialog t={t} {...mint.endorseDialog} />
    </ResponsiveModalFrame>
  );
}

/**
 * Which editable sections a phase leaves standing. A blocked target keeps the
 * picker — changing the target is the only way forward. A failure is a result
 * like success and hides the form; "Back to edit" brings it back.
 */
function standingSections(phase: TransactionPhase): "all" | "target" | "none" {
  switch (phase) {
    case "form":
      return "all";
    case "blocked":
      return "target";
    case "busy":
    case "review":
    case "done":
    case "failed":
      return "none";
    default:
      return assertPhaseHandled(phase);
  }
}
