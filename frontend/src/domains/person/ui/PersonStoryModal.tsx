import { adjustCount } from "../../../shared/model/chainUint";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { User, BookOpen, Star } from "lucide-react";
import EndorseCompactModal from "./EndorseCompactModal";
import { useStoryRecordOrder } from "./useStoryRecordOrder";
import { sortRecordsForReading } from "../config/recordTypeGroups";
import {
  NodeData,
  hasDetailedStory as hasDetailedStoryFn,
  nftLifeFacts,
  genderText as genderTextFn,
  isMinted,
  nftDisplayName,
  getStoryPresentation,
} from "../../../shared/model";
import { ResponsiveModalFrame, useResponsiveModalMode, useToast } from "../../../shared/ui";
import { getRecordTypeOptions } from "../config/recordTypes";
import { useNftStoryAccess } from "../queries/useNftStoryAccess";
import type { EndorseSuccessHandler } from "./EndorseModalProvider";
import {
  BasicStorySection,
  DetailedStorySection,
  StoryEmptyState,
  StoryIdentitySection,
  StoryLifeEventsSection,
  type StoryData,
} from "./PersonStoryModalSections";
import { DetailToolbarButton } from "./NodeDetailModalSections";
import { PersonModalIcon } from "./TokenArtwork";
import { useTokenDetail } from "../queries/useTokenDetail";

interface PersonStoryModalProps {
  person: NodeData;
  isOpen: boolean;
  onClose: () => void;
  onEndorseSuccess?: EndorseSuccessHandler;
}

export default function PersonStoryModal({
  person: selected,
  isOpen,
  onClose,
  onEndorseSuccess,
}: PersonStoryModalProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const { detail, loading, error } = useTokenDetail(isOpen ? selected.tokenId : undefined);
  const person = detail?.node ?? selected;
  // Keep the last verified owner visible only until the refreshed detail lands.
  const owner = detail ? detail.node.owner : selected.owner;
  const storyAccess = useNftStoryAccess(isOpen ? person.tokenId : null);
  const nameContainerRef = useRef<HTMLDivElement | null>(null);
  const nameTextRef = useRef<HTMLSpanElement | null>(null);
  const [marquee, setMarquee] = useState(false);

  const storyData: StoryData = {
    records: detail?.story?.records ?? [],
    fullStory: detail?.story?.fullStory ?? "",
    integrity: detail?.story?.integrity ?? { missing: [], lengthMatch: true, hashMatch: null, computedLength: 0 },
    loading,
    integrityChecking: false,
    error: error || (detail && !detail.story)
      ? t("storyRecordsModal.fetchError", "Failed to load story data")
      : undefined,
  };

  const [expandedRecords, setExpandedRecords] = useState<Set<number>>(new Set());
  const [viewMode, setViewMode] = useState<"records" | "full">("records");
  const [recordOrder, setRecordOrder] = useStoryRecordOrder();
  const [entered, setEntered] = useState(false);
  const [showEndorseModal, setShowEndorseModal] = useState(false);
  const [endorsementCount, setEndorsementCount] = useState<number | string>(person.endorsementCount ?? 0);
  const isDesktop = useResponsiveModalMode();

  const personHasDetailedStory = useMemo(() => hasDetailedStoryFn(person), [person]);

  const recordTypeOptions = useMemo(() => getRecordTypeOptions(t), [t]);

  const getRecordTypeLabel = useCallback(
    (type: number | string | null | undefined) => {
      if (type === null || type === undefined || type === "") {
        return recordTypeOptions[0]?.label || t("recordTypes.unknown", "Unknown");
      }
      const numericType = Number(type);
      if (Number.isFinite(numericType)) {
        const match = recordTypeOptions.find((opt) => opt.value === numericType);
        if (match) return match.label;
      }
      return t("recordTypes.unknown", "Unknown");
    },
    [recordTypeOptions, t],
  );

  useEffect(() => {
    setEndorsementCount(person.endorsementCount ?? 0);
  }, [person.endorsementCount, person.personHash, person.versionIndex]);

  const presentation = useMemo(
    () => getStoryPresentation(storyData.records, person.storyMetadata),
    [storyData.records, person.storyMetadata],
  );
  // Records and full text follow the viewer's order — the same choice, and the
  // same remembered preference, as the story editor.
  const orderedRecords = useMemo(
    () =>
      recordOrder === "reading"
        ? sortRecordsForReading(presentation.records)
        : presentation.records,
    [presentation.records, recordOrder],
  );
  const presentedStoryData = {
    ...storyData,
    records: orderedRecords,
    fullStory: orderedRecords.map((record) => record.content).join(""),
  };
  const biography = presentation.biography;
  const basicStory =
    biography && !biography.unsupportedSchema ? biography.content : person.nftPublicStory;
  const recordsCount = presentation.totalRecords;
  const lengthBytes = presentation.totalPayloadLength;

  const lifeFacts = nftLifeFacts(person, t("search.hashCalculator.genderOptions.unknown", "Unknown"));

  // Gender text
  const genderText = useMemo(() => genderTextFn(person.gender, t as any), [person.gender, t]);

  // Copy function
  const copyText = useCallback(
    async (text: string) => {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(text);
          toast.success(t("common.copied", "Copied"));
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
        // Using deprecated execCommand as fallback for older browsers
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) {
          toast.success(t("common.copied", "Copied"));
        } else {
          toast.error(t("common.copyFailed", "Failed to copy"));
        }
        return ok;
      } catch {
        toast.error(t("common.copyFailed", "Failed to copy"));
        return false;
      }
    },
    [t, toast],
  );

  // Toggle record expansion
  const toggleRecord = (index: number) => {
    setExpandedRecords((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  // Remove unused handlePreload function - preloading is handled in PersonStoryCard

  // Determine if name overflows to enable marquee
  useEffect(() => {
    if (!isOpen) return;
    const check = () => {
      if (nameContainerRef.current && nameTextRef.current) {
        const need = nameTextRef.current.scrollWidth > nameContainerRef.current.clientWidth + 4;
        setMarquee(need);
      }
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [isOpen, person.fullName]);

  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => setEntered(true));
    } else {
      setEntered(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const modalTitle = (
    <span ref={nameContainerRef} className="relative block overflow-hidden">
      <span
        ref={nameTextRef}
        className={`inline-block pr-8 ${marquee ? "will-change-transform animate-[marquee_15s_linear_infinite]" : ""}`}
      >
        {isMinted(person) ? nftDisplayName(person, person.tokenId!) : person.fullName || `Person ${person.personHash.slice(0, 8)}...`}
      </span>
      {marquee && (
        <span className="pointer-events-none absolute inset-y-0 right-0 w-16 bg-linear-to-l from-white dark:from-gray-950 to-transparent" />
      )}
    </span>
  );

  const modalDescription = (
    <div className="flex flex-wrap items-center gap-2">
      {genderText && <span className="text-xs text-ink-muted">{genderText}</span>}
      {isMinted(person) && (person.nickname || person.fullName) && (
        <>
          {genderText && <span className="w-1 h-1 rounded-full bg-hairline-strong" aria-hidden />}
          <span className="font-mono text-xs text-ink-muted">#{person.tokenId}</span>
        </>
      )}
    </div>
  );

  const personMinted = isMinted(person);
  const showEndorse = BigInt(endorsementCount) > 0n;

  // Same entries and priority as the node detail toolbar: once minted, reading the
  // encyclopedia leads and the paid endorsement becomes secondary.
  const modalToolbar =
    showEndorse || personMinted ? (
      <>
        {personMinted && (
          <DetailToolbarButton
            variant="primary"
            icon={BookOpen}
            label={t("familyTree.nodeDetail.encyclopedia", "Encyclopedia")}
            accessibleLabel={t("people.viewEncyclopedia", "View Encyclopedia")}
            onClick={() =>
              window.open(
                `/person/${person.tokenId || person.id}`,
                "_blank",
                "noopener,noreferrer",
              )
            }
          />
        )}
        {showEndorse && (
          <DetailToolbarButton
            variant={personMinted ? "secondary" : "primary"}
            icon={Star}
            label={t("endorse.endorse", "Endorse")}
            accessibleLabel={t("people.clickToEndorse", "Click to endorse this version")}
            onClick={() => setShowEndorseModal(true)}
          >
            <span className="font-mono opacity-80">{endorsementCount}</span>
          </DetailToolbarButton>
        )}
      </>
    ) : null;

  return (
    <ResponsiveModalFrame
      isOpen={isOpen}
      onClose={onClose}
      isDesktop={isDesktop}
      ariaLabel={isMinted(person) ? nftDisplayName(person, person.tokenId!) : person.fullName || `Person ${person.personHash.slice(0, 8)}...`}
      icon={
        isMinted(person) && person.hasAvatar
          ? <PersonModalIcon tokenId={person.tokenId} hasAvatar />
          : <User aria-hidden className="w-[18px] h-[18px]" strokeWidth={1.75} />
      }
      title={modalTitle}
      description={modalDescription}
      toolbar={modalToolbar}
      entered={entered}
      closeLabel={t("common.close", "Close")}
    >
      <EndorseCompactModal
        isOpen={showEndorseModal}
        onClose={() => setShowEndorseModal(false)}
        personHash={person.personHash}
        versionIndex={Number(person.versionIndex || 1)}
        versionData={{
          fullName: person.fullName,
          endorsementCount,
        }}
        onSuccess={(receipt) => {
          setEndorsementCount((c) => adjustCount(c, 1));
          onEndorseSuccess?.(
            {
              personHash: person.personHash,
              versionIndex: Number(person.versionIndex || 1),
              fullName: person.fullName,
              endorsementCount,
            },
            1,
            receipt,
          );
        }}
        onCancelled={(receipt) => {
          setEndorsementCount((count) => adjustCount(count, -1));
          onEndorseSuccess?.(person, -1, receipt);
        }}
      />
      <div className="flex-1 overflow-y-auto overscroll-contain overflow-x-hidden min-h-0 touch-pan-y">
        <div className="p-5 space-y-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <StoryLifeEventsSection t={t} {...lifeFacts} />

          <StoryIdentitySection t={t} person={person} owner={owner} copyText={copyText} />
          {!!detail?.warning && detail.story && (
            <p role="status" className="text-sm text-danger">
              {t("person.partialDetail", "Some details could not be loaded.")}
            </p>
          )}

          {/* Story Content */}
          <div className="space-y-6">
            <BasicStorySection
              t={t}
              story={basicStory}
              title={person.nftPublicStoryTitle}
              biography={biography}
            />
            <DetailedStorySection
              t={t}
              person={person}
              canEditStory={storyAccess.canEdit}
              storyData={presentedStoryData}
              recordsCount={recordsCount}
              lengthBytes={lengthBytes}
              viewMode={viewMode}
              recordOrder={recordOrder}
              onRecordOrderChange={setRecordOrder}
              expandedRecords={expandedRecords}
              personHasDetailedStory={personHasDetailedStory}
              onViewModeChange={setViewMode}
              onToggleRecord={toggleRecord}
              getRecordTypeLabel={getRecordTypeLabel}
              copyText={copyText}
            />
            {!storyData.error && !person.nftPublicStory &&
              !(
                personHasDetailedStory ||
                person.storyMetadata ||
                storyData.records.length > 0 ||
                !!storyData.fullStory ||
                storyData.integrity.computedLength > 0 ||
                storyData.loading
              ) && <StoryEmptyState t={t} icon="book" />}
          </div>
        </div>
      </div>
    </ResponsiveModalFrame>
  );
}
