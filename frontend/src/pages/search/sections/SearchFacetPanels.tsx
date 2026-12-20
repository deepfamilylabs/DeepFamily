import { useId, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  FileText,
  Image as ImageIcon,
  Star,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import { TokenThumbnail, usePersonGateway } from "../../../domains/person";
import {
  formatUnixSeconds,
  formatYMD,
  genderText,
  matchesStoryRecordSearch,
  nftProfileName,
} from "../../../shared/model";
import { CopyIconButton } from "../../../shared/ui";
import type { UnifiedSearch } from "../hooks/useUnifiedSearch";
import type { SearchFacetKey } from "../model/searchSubject";
import { EmptyResult, RowAction } from "../ui/UnifiedSearchUi";
import { HashInline } from "../ui/SearchPageUi";

const ROW = "p-4 transition-colors hover:bg-surface-alt";
const CHIP =
  "flex items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 min-w-0 w-fit max-w-full";
const LABEL = "text-xs text-ink-muted whitespace-nowrap shrink-0 text-right";

export function FacetPanel({ unified }: { unified: UnifiedSearch }) {
  switch (unified.activeFacet) {
    case "versions":
      return <VersionsPanel unified={unified} />;
    case "trustedEndorsers":
      return <TrustedEndorsersPanel unified={unified} />;
    case "endorsement":
      return <EndorsementPanel unified={unified} />;
    case "children":
      return <ChildrenPanel unified={unified} />;
    case "storyRecords":
      return <StoryRecordsPanel unified={unified} />;
    case "personNfts":
      return <PersonNftsPanel unified={unified} />;
    case "accountVersions":
      return <AccountVersionsPanel unified={unified} />;
    case "accountEndorsements":
      return <AccountEndorsementsPanel unified={unified} />;
    case "accountNfts":
      return <AccountNftsPanel unified={unified} />;
    default:
      return null;
  }
}

/**
 * Any value the query box can resolve (person hash, address, token id) is a
 * link back into search, so a result never has to be copy-pasted to be followed.
 */
function SubjectValue({
  unified,
  value,
  className = "min-w-0 font-mono text-xs text-ink",
}: {
  unified: UnifiedSearch;
  value: string;
  className?: string;
}) {
  // Accounts are 40 hex digits and hashes 64; the app abbreviates them
  // differently (shortAddress 8/6 vs formatHashMiddle 10/8), so match that.
  const isAddress = /^0x[0-9a-fA-F]{40}$/.test(value);
  return (
    <button
      type="button"
      onClick={() => unified.searchFor(value)}
      title={unified.t("search.unified.searchThis", "Search this")}
      className="flex min-w-0 cursor-pointer items-center rounded-xs text-left transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
    >
      <HashInline
        value={value}
        className={className}
        prefix={isAddress ? 8 : 10}
        suffix={isAddress ? 6 : 8}
      />
    </button>
  );
}

/** Every minted token has a canonical page; a result row should offer it. */
function EncyclopediaLink({ unified, tokenId }: { unified: UnifiedSearch; tokenId: number | string }) {
  return (
    <Link
      to={`/person/${tokenId}`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-hairline px-3 py-1.5 text-xs text-ink-muted transition-colors hover:text-ink"
    >
      <BookOpen size={12} aria-hidden="true" />
      {unified.t("familyTree.nodeDetail.encyclopedia", "Encyclopedia")}
    </Link>
  );
}

function NoRows({
  unified,
  icon,
  description,
}: {
  unified: UnifiedSearch;
  icon: React.ReactNode;
  description?: string;
}) {
  return <EmptyResult icon={icon} title={unified.t("search.noData")} description={description} />;
}

function VersionsPanel({ unified }: { unified: UnifiedSearch }) {
  const { t, search } = unified;
  const rows = search.versions.state.data ?? [];

  if (rows.length === 0) {
    return <NoRows unified={unified} icon={<FileText size={22} aria-hidden="true" />} />;
  }

  return (
    <div className="divide-y divide-hairline">
      {rows.map((version, index) => {
        const { versionIndex, stats } = version;
        const minted = stats?.isMinted ? stats : undefined;
        return (
          <div key={index} className={ROW}>
            <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
                v{versionIndex}
              </span>
              <div className="flex min-w-0 flex-1 items-center gap-2 text-ink-muted">
                <span className="shrink-0 whitespace-nowrap">
                  {t("search.versionsQuery.creator")}:
                </span>
                <div className={CHIP}>
                  <SubjectValue unified={unified} value={String(version.addedBy || "")} />
                  <CopyIconButton
                    onClick={() => unified.onCopy(String(version.addedBy || ""))}
                    label={t("search.copy", "Copy") as string}
                    size="xs"
                  />
                </div>
              </div>
              <span className="text-xs text-ink-subtle">
                {version.timestamp
                  ? formatUnixSeconds(version.timestamp)
                  : t("search.versionsQuery.unknown")}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {BigInt(version.endorsementCount) > 0n ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary">
                    <Star size={12} aria-hidden="true" />
                    {version.endorsementCount}
                  </span>
                ) : null}
                {!stats && <span className="text-xs text-ink-muted">{t("search.nftUnavailable")}</span>}
                {minted ? (
                  <RowAction
                    tone="info"
                    onClick={() => unified.searchFor(String(minted.displayTokenId))}
                    icon={<ImageIcon size={12} aria-hidden="true" />}
                  >
                    NFT #{minted.displayTokenId}
                  </RowAction>
                ) : null}
                {minted ? <EncyclopediaLink unified={unified} tokenId={minted.displayTokenId} /> : null}
                {versionIndex >= 1 ? (
                  <RowAction
                    onClick={() => unified.focusVersion(versionIndex, "trustedEndorsers")}
                    icon={<Star size={12} aria-hidden="true" />}
                  >
                    {t(FACET_LABELS.trustedEndorsers.key, FACET_LABELS.trustedEndorsers.fallback)}
                  </RowAction>
                ) : null}
                <RowAction
                  onClick={() => unified.focusVersion(versionIndex, "children")}
                  icon={<Users size={12} aria-hidden="true" />}
                >
                  {t(FACET_LABELS.children.key, FACET_LABELS.children.fallback)}
                </RowAction>
              </div>
            </div>

            <div className="flex flex-col gap-1 text-sm">
              <ParentRow
                unified={unified}
                label={t("search.versionsQuery.fatherHash")}
                hash={version.fatherHash}
                versionIndex={Number(version.fatherVersionIndex)}
              />
              <ParentRow
                unified={unified}
                label={t("search.versionsQuery.motherHash")}
                hash={version.motherHash}
                versionIndex={Number(version.motherVersionIndex)}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const ZERO_HASH = `0x${"0".repeat(64)}`;

function ParentRow({
  unified,
  label,
  hash,
  versionIndex,
}: {
  unified: UnifiedSearch;
  label: string;
  hash: string | undefined;
  versionIndex: number;
}) {
  const { t } = unified;
  const value = String(hash ?? "");
  const known = value.length > 0 && value !== ZERO_HASH;

  return (
    <div className="grid min-h-[28px] grid-cols-[80px_1fr] items-center gap-2">
      <span className={LABEL}>{label}</span>
      {known ? (
        <div className="flex min-w-0 items-center gap-2 overflow-hidden">
          <div className={CHIP}>
            <SubjectValue unified={unified} value={value} />
            <CopyIconButton
              onClick={() => unified.onCopy(value)}
              label={t("search.copy", "Copy") as string}
              size="xs"
            />
          </div>
          <span className="shrink-0 text-xs whitespace-nowrap text-ink-subtle">
            (v{versionIndex})
          </span>
        </div>
      ) : (
        <span className="text-xs text-ink-subtle">{t("search.versionsQuery.unknown")}</span>
      )}
    </div>
  );
}

function TrustedEndorsersPanel({ unified }: { unified: UnifiedSearch }) {
  const { t, search } = unified;
  const accounts = search.trustedEndorsers.state.data.accounts ?? [];

  if (accounts.length === 0) {
    return (
      <NoRows
        unified={unified}
        icon={<Star size={22} aria-hidden="true" />}
        description={t(
          "search.unified.empty.trustedEndorsers",
          "No endorsement sources recorded for this version.",
        )}
      />
    );
  }

  return (
    <div className="divide-y divide-hairline">
      {accounts.map((account, index) => (
        <div key={index} className={`${ROW} flex flex-wrap items-center gap-4`}>
          <span className="w-20 shrink-0 text-sm text-ink-muted">
            {t("search.trustedEndorsersQuery.account")}:
          </span>
          <div className={CHIP}>
            <SubjectValue unified={unified} value={account} />
            <CopyIconButton
              onClick={() => unified.onCopy(account)}
              label={t("search.copy", "Copy") as string}
              size="xs"
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function EndorsementPanel({ unified }: { unified: UnifiedSearch }) {
  const { t, search } = unified;
  const rows = search.endorsement.state.data;

  if (rows.length === 0) {
    return <NoRows unified={unified} icon={<Star size={22} aria-hidden="true" />} />;
  }

  return (
    <div className="divide-y divide-hairline">
      {rows.map(({ versionIndex, displayTokenId: tokenId, endorsementCount, isMinted }, index) => {
        return (
          <div key={index} className={`${ROW} flex flex-wrap items-center gap-x-8 gap-y-2 text-sm`}>
            <div className="flex items-center gap-2">
              <span className="text-ink-muted">{t("search.endorsementQuery.version")}:</span>
              <span className="rounded-md bg-surface-muted px-2 py-0.5 font-medium text-ink">
                v{versionIndex}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-ink-muted">
                {t("search.endorsementQuery.endorsementCount")}:
              </span>
              <span className="font-bold text-primary">{endorsementCount}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-ink-muted">{t("search.endorsementQuery.tokenId")}:</span>
              {isMinted ? (
                <button
                  type="button"
                  onClick={() => unified.searchFor(String(tokenId))}
                  title={t("search.unified.searchThis", "Search this")}
                  className="cursor-pointer font-mono text-ink transition-colors hover:text-primary"
                >
                  #{tokenId}
                </button>
              ) : (
                <span className="font-mono text-ink-subtle">#{tokenId}</span>
              )}
            </div>
            {isMinted ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <RowAction
                  onClick={() => unified.focusToken(tokenId, "storyRecords", Number(versionIndex))}
                  icon={<FileText size={12} aria-hidden="true" />}
                >
                  {t(FACET_LABELS.storyRecords.key, FACET_LABELS.storyRecords.fallback)}
                </RowAction>
                <EncyclopediaLink unified={unified} tokenId={tokenId} />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function ChildrenPanel({ unified }: { unified: UnifiedSearch }) {
  const { t, search } = unified;
  const { childHashes = [], childVersions = [] } = search.children.state.data;

  if (childHashes.length === 0) {
    return (
      <NoRows
        unified={unified}
        icon={<Users size={22} aria-hidden="true" />}
        description={t(
          "search.unified.empty.children",
          "No children recorded under this version. Other versions may record different family links.",
        )}
      />
    );
  }

  return (
    <div className="grid gap-3 p-4 sm:grid-cols-2">
      {childHashes.map((childHash, index) => {
        const identity =
          unified.rowIdentities[unified.identityKey(childHash, Number(childVersions[index] ?? 0))];
        const name = nftProfileName(identity);
        return (
          // Two distinct targets: the person, and the NFT minted from them.
          // A single card-wide button swallowed the token badge's click.
          <div
            key={index}
            className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-surface-alt px-4 py-3 transition-colors hover:border-primary/40"
          >
            <button
              type="button"
              onClick={() => unified.searchFor(childHash)}
              title={t("search.unified.searchThis", "Search this")}
              className="min-w-0 flex-1 cursor-pointer text-left transition-colors hover:text-primary"
            >
              {name ? (
                <span className="mb-1 block truncate text-sm font-semibold text-ink">
                  {name}
                </span>
              ) : (
                <span className="mb-1 block text-xs text-ink-subtle">
                  {t("search.childrenQuery.childHash")}
                </span>
              )}
              <HashInline value={childHash} className="block font-mono text-xs text-ink-muted" />
            </button>
            <span className="flex shrink-0 items-center gap-2">
              {identity?.profileUnavailable && <ProfileUnavailable unified={unified} />}
              {identity?.tokenId !== undefined ? (
                <button
                  type="button"
                  onClick={() => unified.searchFor(String(identity.tokenId))}
                  title={t("search.unified.searchThis", "Search this")}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-info/10 px-2 py-0.5 text-xs font-semibold text-info transition-opacity hover:opacity-80"
                >
                  <ImageIcon size={11} aria-hidden="true" />#{identity.tokenId}
                </button>
              ) : null}
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
                v{childVersions[index]}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function StoryRecordsPanel({ unified }: { unified: UnifiedSearch }) {
  const { t, search } = unified;
  const records = search.storyRecords.state.data ?? [];
  const [query, setQuery] = useState("");
  const filterId = useId();
  const filteredRecords = records.filter((record) => matchesStoryRecordSearch(record, query));

  if (records.length === 0) {
    return <NoRows unified={unified} icon={<FileText size={22} aria-hidden="true" />} />;
  }

  return (
    <div className="divide-y divide-hairline">
      <div className="space-y-1.5 p-4">
        <label htmlFor={filterId} className="block text-xs font-medium text-ink-muted">
          {t("search.storyRecordsQuery.filterLabel", "Filter loaded records by title or content")}
        </label>
        <input
          id={filterId}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full rounded-lg border border-hairline bg-surface px-3 py-2 text-sm text-ink focus:border-primary focus:ring-1 focus:ring-primary"
        />
      </div>
      {filteredRecords.length === 0 && (
        <p role="status" className="p-4 text-sm text-ink-muted">
          {t("search.storyRecordsQuery.noMatches", "No matching loaded records")}
        </p>
      )}
      {filteredRecords.map((record: any, index: number) => (
        <div key={record.recordIndex ?? index} className={ROW}>
          {record.title?.trim() && (
            <h3 className="mb-3 break-words font-semibold text-ink">{record.title}</h3>
          )}
          <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold text-ink-muted">
              #{Number(record.displayIndex ?? Number(record.recordIndex) + 1)}
            </span>
            <span className="text-xs text-ink-subtle">
              {record.timestamp
                ? formatUnixSeconds(record.timestamp)
                : t("search.versionsQuery.unknown")}
            </span>
            <div className="ml-auto flex items-center gap-2 text-ink-muted">
              <span className="text-xs">{t("search.storyRecordsQuery.recordType")}:</span>
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
                {search.recordTypes.getRecordTypeLabel(Number(record.recordType ?? 0))}
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <div className="max-h-32 overflow-y-auto rounded-xl bg-surface-alt p-3 text-sm leading-relaxed text-ink-muted">
              {record.content || (
                <span className="text-ink-subtle italic">{t("search.noData")}</span>
              )}
            </div>
            <div className="flex flex-col gap-2 text-xs text-ink-muted">
              <DataRow
                unified={unified}
                label={t("search.storyRecordsQuery.payloadHash")}
                value={String(record.payloadHash || "")}
              />
              {record.author ? (
                <DataRow
                  unified={unified}
                  label={t("search.storyRecordsQuery.author")}
                  value={String(record.author)}
                  searchable
                />
              ) : null}
              {record.attachmentURI && record.attachmentURI.length > 0 ? (
                <div className="grid grid-cols-[80px_1fr] items-center gap-2">
                  <span className={LABEL}>{t("search.storyRecordsQuery.attachmentURI")}</span>
                  <div className={CHIP}>
                    <HashInline
                      value={String(record.attachmentURI)}
                      className="min-w-0 flex-1 font-mono"
                    />
                    <CopyIconButton
                      onClick={() => unified.onCopy(String(record.attachmentURI))}
                      label={t("search.copy", "Copy") as string}
                      size="xs"
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function DataRow({
  unified,
  label,
  value,
  searchable = false,
}: {
  unified: UnifiedSearch;
  label: string;
  value: string;
  searchable?: boolean;
}) {
  return (
    <div className="grid grid-cols-[80px_1fr] items-center gap-2">
      <span className={LABEL}>{label}</span>
      <div className={CHIP}>
        {searchable ? (
          <SubjectValue unified={unified} value={value} className="min-w-0 flex-1 font-mono" />
        ) : (
          <HashInline value={value} className="min-w-0 flex-1 font-mono" />
        )}
        <CopyIconButton
          onClick={() => unified.onCopy(value)}
          label={unified.t("search.copy", "Copy") as string}
          size="xs"
        />
      </div>
    </div>
  );
}

function PortraitButton({ tokenId, unified }: { tokenId: number | string; unified: UnifiedSearch }) {
  const [show, setShow] = useState(false);
  return show ? <TokenThumbnail tokenId={tokenId} hasAvatar className="size-14" /> : (
    <RowAction onClick={() => setShow(true)} icon={<ImageIcon size={12} aria-hidden="true" />}>
      {unified.t("mintNFT.avatarPublic", "Public portrait")}
    </RowAction>
  );
}

function BiographyPreview({ tokenId, unified }: { tokenId: string; unified: UnifiedSearch }) {
  const gateway = usePersonGateway();
  const { t } = unified;
  const [status, setStatus] = useState<"idle" | "loading" | "failed" | "empty">("idle");
  const [story, setStory] = useState<{ title?: string; text: string }>();
  const title = t("storyRecordsModal.biographyTitle", "Biography");
  async function load() {
    setStatus("loading");
    try {
      const core = (await gateway?.getStoryPreviews([tokenId], new Set([tokenId])))?.get(tokenId);
      if (!core || core.biographyUnavailable) setStatus("failed");
      else if (!core.nftPublicStory?.trim()) setStatus("empty");
      else setStory({ title: core.nftPublicStoryTitle, text: core.nftPublicStory });
    } catch {
      setStatus("failed");
    }
  }
  if (story) return (
    <div className="rounded-lg bg-surface-alt px-3 py-2 text-xs leading-relaxed text-ink-muted">
      <h4 className="mb-1.5 break-words font-semibold text-ink">{story.title?.trim() ? story.title : title}</h4>
      <p className="line-clamp-2">{story.text}</p>
    </div>
  );
  return (
    <div className="flex items-center gap-2 text-xs text-ink-muted">
      <button type="button" className="text-primary hover:underline" disabled={status === "loading" || status === "empty"}
        onClick={() => void load()}>{title}{status === "loading" ? "…" : ""}</button>
      {status === "failed" && t("storyRecordsModal.biographyUnavailable", "The biography could not be loaded.")}
      {status === "empty" && t("storyRecordsModal.noStory", "No story content")}
    </div>
  );
}

function ProfileUnavailable({ unified }: { unified: UnifiedSearch }) {
  return (
    <span className="text-xs text-ink-muted">
      {unified.t("search.profileUnavailable", "NFT profile temporarily unavailable")}
    </span>
  );
}

function PersonNftsPanel({ unified }: { unified: UnifiedSearch }) {
  const { t } = unified;
  const rows = unified.personNfts.state.data;

  if (rows.length === 0) {
    return (
      <NoRows
        unified={unified}
        icon={<ImageIcon size={22} aria-hidden="true" />}
        description={t(
          "search.unified.empty.personNfts",
          "No version of this person has been minted yet. Minting requires a prior endorsement.",
        )}
      />
    );
  }

  return (
    <div className="divide-y divide-hairline">
      {rows.map((row) => {
        if ("unavailableAt" in row) {
          return (
            <div key={`missing-${row.unavailableAt}`} className={ROW} role="status">
              v{row.versionIndex} · {t("search.nftUnavailable", "NFT temporarily unavailable")}
            </div>
          );
        }
        const core = row.core;
        const name = nftProfileName(core);
        const birth = [
          formatYMD(core?.birthYear, core?.birthMonth, core?.birthDay, core?.isBirthBC),
          core?.birthPlace,
        ]
          .filter(Boolean)
          .join(" · ");
        const death = [
          formatYMD(core?.deathYear, core?.deathMonth, core?.deathDay, core?.isDeathBC),
          core?.deathPlace,
        ]
          .filter(Boolean)
          .join(" · ");
        const facts = [
          genderText(core?.gender, t as any),
          birth ? `${t("familyTree.nodeDetail.birth")} ${birth}` : "",
          death ? `${t("familyTree.nodeDetail.death")} ${death}` : "",
        ].filter(Boolean);

        return (
          <div key={row.tokenId} className={`${ROW} flex flex-col gap-2.5`}>
            <div className="flex flex-wrap items-center gap-3">
              {row.profileUnavailable && <ProfileUnavailable unified={unified} />}
              {core?.hasAvatar && <PortraitButton tokenId={row.tokenId} unified={unified} />}
              <RowAction
                tone="info"
                onClick={() => unified.searchFor(String(row.tokenId))}
                icon={<ImageIcon size={12} aria-hidden="true" />}
              >
                #{row.tokenId}
              </RowAction>
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
                v{row.versionIndex}
              </span>
              {name && <span className="truncate text-sm font-semibold text-ink">{name}</span>}
              <div className="flex-1" />
              {row.cumulativeEndorsementCount > 0n ? (
                <span
                  title={t("familyTree.nodeDetail.cumulativeEndorsements", "Cumulative endorsements")}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-1 text-xs font-semibold text-primary"
                >
                  <Star size={12} aria-hidden="true" />
                  {row.cumulativeEndorsementCount.toString()}
                </span>
              ) : null}
              <div className="flex flex-wrap items-center gap-1.5">
                <RowAction
                  onClick={() => unified.focusToken(row.tokenId, "storyRecords", row.versionIndex)}
                  icon={<FileText size={12} aria-hidden="true" />}
                >
                  {t(FACET_LABELS.storyRecords.key, FACET_LABELS.storyRecords.fallback)}
                </RowAction>
                <EncyclopediaLink unified={unified} tokenId={row.tokenId} />
              </div>
            </div>

            {facts.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                {facts.map((fact, index) => (
                  <span key={fact} className="flex items-center gap-2">
                    {index > 0 ? <span className="text-ink-subtle">·</span> : null}
                    {fact}
                  </span>
                ))}
              </div>
            ) : null}

            <BiographyPreview tokenId={row.tokenId} unified={unified} />
          </div>
        );
      })}
    </div>
  );
}

/** The creator facet reads logs, so it can legitimately be incomplete. */
function TruncatedNotice({ unified }: { unified: UnifiedSearch }) {
  return (
    <div className="flex items-start gap-2.5 border-b border-hairline bg-warning/5 px-4 py-3">
      <AlertTriangle size={15} className="mt-px shrink-0 text-warning" aria-hidden="true" />
      <p className="text-xs leading-relaxed text-ink-muted">
        {unified.t(
          "search.unified.empty.truncated",
          "Only recent blocks were scanned, so older records may be missing. Set VITE_DF_EVENT_FROM_BLOCK to the deployment block for a complete scan.",
        )}
      </p>
    </div>
  );
}

function MintedName({
  unified,
  personHash,
  versionIndex,
}: {
  unified: UnifiedSearch;
  personHash: string;
  versionIndex: number;
}) {
  const identity = unified.rowIdentities[unified.identityKey(personHash, versionIndex)];
  if (!identity) return null;
  if (identity.tokenId === undefined) return <ProfileUnavailable unified={unified} />;
  const name = nftProfileName(identity);
  return (
    <>
      {name && <span className="truncate text-sm font-medium text-ink">{name}</span>}
      {identity.profileUnavailable && <ProfileUnavailable unified={unified} />}
      <button
        type="button"
        onClick={() => unified.searchFor(String(identity.tokenId))}
        title={unified.t("search.unified.searchThis", "Search this")}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-info/10 px-2 py-0.5 text-xs font-semibold text-info transition-opacity hover:opacity-80"
      >
        <ImageIcon size={11} aria-hidden="true" />#{identity.tokenId}
      </button>
    </>
  );
}

function PersonHashCell({ unified, personHash }: { unified: UnifiedSearch; personHash: string }) {
  return (
    <>
      <div className={CHIP}>
        <SubjectValue unified={unified} value={personHash} />
        <CopyIconButton
          onClick={() => unified.onCopy(personHash)}
          label={unified.t("search.copy", "Copy") as string}
          size="xs"
        />
      </div>
    </>
  );
}

function AccountVersionsPanel({ unified }: { unified: UnifiedSearch }) {
  const { t } = unified;
  const facet = unified.accountFacets.versions;
  const rows = facet.state.data;

  if (rows.length === 0) {
    return <NoRows unified={unified} icon={<FileText size={22} aria-hidden="true" />} />;
  }

  return (
    <div>
      {facet.state.truncated ? <TruncatedNotice unified={unified} /> : null}
      <div className="divide-y divide-hairline">
        {rows.map((row, index) => (
          <div key={index} className={`${ROW} flex flex-wrap items-center gap-3`}>
            <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
              v{row.versionIndex}
            </span>
            <MintedName
              unified={unified}
              personHash={row.personHash}
              versionIndex={row.versionIndex}
            />
            <PersonHashCell unified={unified} personHash={row.personHash} />
            <div className="flex-1" />
            <span className="text-xs text-ink-subtle">
              {row.timestamp ? formatUnixSeconds(row.timestamp) : t("search.versionsQuery.unknown")}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function AccountEndorsementsPanel({ unified }: { unified: UnifiedSearch }) {
  const { t } = unified;
  const rows = unified.accountFacets.endorsements.state.data;

  if (rows.length === 0) {
    return <NoRows unified={unified} icon={<Star size={22} aria-hidden="true" />} />;
  }

  return (
    <div className="divide-y divide-hairline">
      {rows.map((row, index) => (
        <div key={index} className={`${ROW} flex flex-wrap items-center gap-3`}>
          <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
            v{row.versionIndex}
          </span>
          <MintedName
            unified={unified}
            personHash={row.personHash}
            versionIndex={row.versionIndex}
          />
          <PersonHashCell unified={unified} personHash={row.personHash} />
          <div className="flex-1" />
          {row.endorsementCount ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-1 text-xs font-semibold text-primary">
              <Star size={12} aria-hidden="true" />
              {row.endorsementCount}
            </span>
          ) : null}
          {row.isMinted ? (
            <>
              <RowAction
                tone="info"
                onClick={() => unified.searchFor(String(row.latestTokenId))}
                icon={<ImageIcon size={12} aria-hidden="true" />}
              >
                {t("familyTree.nodeDetail.latestSubmission", "Latest submission")} #{row.latestTokenId}
              </RowAction>
              <EncyclopediaLink unified={unified} tokenId={row.latestTokenId} />
            </>
          ) : null}
          {row.target.kind === "nft" ? (
            <a className="text-sm text-primary underline" href={`/person/${row.target.tokenId}`} target="_blank" rel="noopener noreferrer">
              {t("endorse.currentChoice", "Current NFT choice")} #{row.target.tokenId}
            </a>
          ) : (
            <span className="text-xs text-ink-muted">{t("endorse.payContributor", "Version contributor")}</span>
          )}
        </div>
      ))}
    </div>
  );
}

function AccountNftsPanel({ unified }: { unified: UnifiedSearch }) {
  const rows = unified.accountFacets.nfts.state.data;

  if (rows.length === 0) {
    return <NoRows unified={unified} icon={<ImageIcon size={22} aria-hidden="true" />} />;
  }

  return (
    <div className="divide-y divide-hairline">
      {rows.map((row) => (
        <div key={row.tokenId} className={`${ROW} flex flex-wrap items-center gap-3`}>
          {row.profileUnavailable && <ProfileUnavailable unified={unified} />}
          {row.hasAvatar && <PortraitButton tokenId={row.tokenId} unified={unified} />}
          <RowAction
            tone="info"
            onClick={() => unified.searchFor(String(row.tokenId))}
            icon={<ImageIcon size={12} aria-hidden="true" />}
          >
            NFT #{row.tokenId}
          </RowAction>
          <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
            v{row.versionIndex}
          </span>
          {row.fullName || row.nickname ? (
            <span className="truncate text-sm font-medium text-ink">{nftProfileName(row)}</span>
          ) : null}
          <PersonHashCell unified={unified} personHash={row.personHash} />
          <div className="flex-1" />
          <EncyclopediaLink unified={unified} tokenId={row.tokenId} />
        </div>
      ))}
    </div>
  );
}

export const FACET_LABELS: Record<SearchFacetKey, { key: string; fallback: string }> = {
  versions: { key: "search.unified.facets.versions", fallback: "Versions" },
  trustedEndorsers: {
    key: "search.unified.facets.trustedEndorsers",
    fallback: "Endorsement sources",
  },
  endorsement: { key: "search.unified.facets.endorsement", fallback: "Endorsement stats" },
  children: { key: "search.unified.facets.children", fallback: "Children" },
  personNfts: { key: "search.unified.facets.personNfts", fallback: "NFTs" },
  storyRecords: { key: "search.unified.facets.storyRecords", fallback: "Story records" },
  accountVersions: { key: "search.unified.facets.accountVersions", fallback: "Versions created" },
  accountEndorsements: {
    key: "search.unified.facets.accountEndorsements",
    fallback: "Endorsements made",
  },
  accountNfts: { key: "search.unified.facets.accountNfts", fallback: "NFTs held" },
};

export const FACET_TOTAL_LABEL_KEYS: Record<SearchFacetKey, string> = {
  versions: "search.totalResults",
  trustedEndorsers: "search.trustedEndorsersQuery.totalSources",
  endorsement: "search.totalResults",
  children: "search.childrenQuery.totalChildren",
  personNfts: "search.totalResults",
  storyRecords: "search.storyRecordsQuery.totalRecords",
  accountVersions: "search.totalResults",
  accountEndorsements: "search.totalResults",
  accountNfts: "search.totalResults",
};
