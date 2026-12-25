import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type {
  ShieldedClaimSummary,
  ShieldedKeySlot,
  ShieldedNoteSummary,
  ShieldedWalletSummary,
} from "../../../shared/workers/shieldedAssetWorkerTypes";
import { formatShieldedTimestamp } from "../model/shieldedBudgetPeriod";
import { formatShieldedAmount } from "../model/shieldedDisplay";
import {
  CHOICE_INPUT,
  TaskHeader,
  TaskSection,
  WarningNotice,
  choiceCardClass,
} from "./inheritanceControls";

const SECONDS_PER_DAY = 86_400n;
/** Up to this many upcoming periods are listed; a longer schedule shows its last one after a gap. */
const UPCOMING_ROWS = 6;

export type ShieldedClaimScheduleRow =
  | { kind: "claimable"; index: string; period: bigint; dueAt?: bigint }
  | { kind: "dueBacklog"; periods: bigint }
  | { kind: "upcoming"; period: bigint; dueAt: bigint }
  | { kind: "gap" };

/** Claimable periods, then the funded periods that are not due yet. */
export function buildShieldedClaimSchedule(
  claim: ShieldedClaimSummary,
  budget?: ShieldedNoteSummary,
): ShieldedClaimScheduleRow[] {
  const claimable = [...claim.periodIndices]
    .sort((first, second) => (BigInt(first) < BigInt(second) ? -1 : 1))
    .map(
      (index): ShieldedClaimScheduleRow => ({
        kind: "claimable",
        index,
        period: BigInt(index) + 1n,
        dueAt:
          budget?.eligibleFrom !== undefined && budget.periodDays !== undefined
            ? BigInt(budget.eligibleFrom) +
              (BigInt(index) + 1n) * BigInt(budget.periodDays) * SECONDS_PER_DAY
            : undefined,
      }),
    );
  const otherDue =
    claim.duePeriods === undefined ? 0n : BigInt(claim.duePeriods) - BigInt(claimable.length);
  const dueRows: ShieldedClaimScheduleRow[] =
    otherDue > 0n ? [...claimable, { kind: "dueBacklog", periods: otherDue }] : claimable;
  if (
    claim.nextDueAt === undefined ||
    claim.nextPeriodIndex === undefined ||
    claim.futurePeriods === undefined ||
    claim.periodDays === undefined
  )
    return dueRows;
  const count = BigInt(claim.futurePeriods);
  const first = BigInt(claim.nextPeriodIndex);
  const step = BigInt(claim.periodDays) * SECONDS_PER_DAY;
  const upcoming = (offset: bigint): ShieldedClaimScheduleRow => ({
    kind: "upcoming",
    period: first + offset + 1n,
    dueAt: BigInt(claim.nextDueAt!) + offset * step,
  });
  const rows: ShieldedClaimScheduleRow[] = [];
  if (count <= BigInt(UPCOMING_ROWS)) {
    for (let offset = 0n; offset < count; offset += 1n) rows.push(upcoming(offset));
  } else {
    for (let offset = 0n; offset < BigInt(UPCOMING_ROWS - 1); offset += 1n)
      rows.push(upcoming(offset));
    rows.push({ kind: "gap" }, upcoming(count - 1n));
  }
  return [...dueRows, ...rows];
}

/** The budget note a claim draws from, which carries its start time and interval. */
export function findShieldedClaimBudget(
  wallet: ShieldedWalletSummary | null,
  claim: ShieldedClaimSummary | undefined,
): ShieldedNoteSummary | undefined {
  return wallet?.notes.find(
    (note) => note.kind === "budget" && !!claim?.budgets.includes(note.commitment),
  );
}

export interface ShieldedClaimComposerProps {
  titleId: string;
  symbol: string;
  decimals: number;
  busy: boolean;
  wallet: ShieldedWalletSummary | null;
  slot: ShieldedKeySlot;
  identityReady: boolean;
  /** Claims from a independent-key budget need the original independent key unlocked. */
  independentKeyReady: boolean;
  claimHandle: string;
  onClaimChange: (value: string) => void;
  claimPeriods: string[];
  onClaimPeriodsChange: (value: string[]) => void;
  /** Why nothing can be claimed, in place of a receipt. */
  notice?: ReactNode;
}

/** The due periods to claim, after choosing a budget when there are several. */
export function ShieldedClaimComposer(props: ShieldedClaimComposerProps) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`shielded.walletKeys.${key}`);
  const { symbol, decimals, busy, wallet, titleId } = props;
  const claims = wallet?.claims.filter((claim) => claim.slot === props.slot) ?? [];
  const defaultClaim = claims.find((claim) => claim.status === "claimable") ?? claims[0];
  const selectedClaim = claims.find((claim) => claim.handle === props.claimHandle) ?? defaultClaim;
  const budgets =
    wallet?.notes.filter((note) => note.kind === "budget" && note.slot === props.slot) ?? [];
  const claimUnavailable =
    !!props.claimHandle && !claims.some((claim) => claim.handle === props.claimHandle);
  const claimSelectionUnavailable =
    !!selectedClaim &&
    props.claimPeriods.some((index) => !selectedClaim.periodIndices.includes(index));
  const schedule = selectedClaim
    ? buildShieldedClaimSchedule(selectedClaim, findShieldedClaimBudget(wallet, selectedClaim))
    : [];
  const dueRows = schedule.filter((row) => row.kind === "claimable" || row.kind === "dueBacklog");
  const laterRows = schedule.filter((row) => row.kind === "upcoming" || row.kind === "gap");
  const date = (seconds: bigint | undefined) =>
    seconds === undefined
      ? undefined
      : (formatShieldedTimestamp(seconds, "date") ?? t("shielded.dateOutOfRange", { symbol }));
  const periodLabel = (period: bigint) =>
    t("shielded.claimPeriodOption", {
      symbol,
      period: String(period),
      amount: formatShieldedAmount(selectedClaim?.amountPerPeriod ?? "0", decimals),
    });
  const remainingAmount = (claim: ShieldedClaimSummary) => {
    const notes = budgets.filter((note) => claim.budgets.includes(note.commitment));
    return formatShieldedAmount(
      claim.totalRemaining ??
        (notes.length ? notes.reduce((sum, note) => sum + BigInt(note.amount), 0n) : claim.amount),
      decimals,
    );
  };
  const interval = (claim: ShieldedClaimSummary) =>
    t("shielded.periodDaysSummary", {
      symbol,
      days: claim.periodDays ?? findShieldedClaimBudget(wallet, claim)?.periodDays ?? "—",
    });
  const toggle = (index: string, checked: boolean) =>
    props.onClaimPeriodsChange(
      checked
        ? [...props.claimPeriods, index].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1))
        : props.claimPeriods.filter((value) => value !== index),
    );

  const header = (
    <TaskHeader
      id={titleId}
      title={t("shielded.actionTitles.claim", { symbol })}
      description={t("shielded.descriptions.claim", { symbol })}
    >
      {!props.identityReady ? (
        <div className="pt-3">
          <WarningNotice>{tr("independentKeyRestoredIdentityHint")}</WarningNotice>
        </div>
      ) : null}
    </TaskHeader>
  );

  // Unlocking or creating keys belongs to the independent key card above.
  if (props.slot === "independent" && !props.independentKeyReady) {
    return (
      <>
        {header}
        <div className="mt-6">
          <WarningNotice>{tr("claimIndependentKeyRequired")}</WarningNotice>
        </div>
      </>
    );
  }

  const selectionNotice =
    claimUnavailable || claimSelectionUnavailable ? (
      <WarningNotice>
        {t("shielded.claimSelectionUnavailable", { symbol })}
        <button
          type="button"
          disabled={busy}
          className="ml-2 font-medium text-orange-700 hover:underline dark:text-orange-300"
          onClick={() => {
            props.onClaimChange(defaultClaim?.handle ?? "");
            props.onClaimPeriodsChange(defaultClaim?.periodIndices ?? []);
          }}
        >
          {t("shielded.reselectClaim", { symbol })}
        </button>
      </WarningNotice>
    ) : null;
  const timeline = (
    <span
      aria-hidden="true"
      className="absolute bottom-6 left-[15px] top-6 w-0.5 rounded-full bg-hairline"
    />
  );

  return (
    <>
      {header}
      {props.notice}
      {claims.length > 1 ? (
        <TaskSection
          id={`${titleId}-budget`}
          step={1}
          title={t("shielded.fields.budgetNote", { symbol })}
        >
          <fieldset
            disabled={busy}
            className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(13.75rem,100%),1fr))] gap-2"
          >
            {claims.map((claim, index) => {
              const selected = claim.handle === selectedClaim?.handle;
              return (
                <label
                  key={claim.handle}
                  className={`flex items-start gap-3 p-3.5 ${choiceCardClass(selected, busy)}`}
                >
                  <input
                    type="radio"
                    name={`${titleId}-budget`}
                    value={claim.handle}
                    className={`${CHOICE_INPUT} mt-0.5`}
                    checked={selected}
                    onChange={() => props.onClaimChange(claim.handle)}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-semibold text-ink">
                      {t("shielded.budgetOption", {
                        symbol,
                        index: index + 1,
                        amount: remainingAmount(claim),
                      })}
                    </span>
                    <span className="text-[13px] text-ink-muted">{interval(claim)}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          {selectionNotice}
        </TaskSection>
      ) : (
        <div className="mt-4 space-y-4 empty:hidden">
          {selectedClaim ? (
            <p className="text-sm font-medium tabular-nums text-ink">
              {t("shielded.budgetRemaining", { symbol, amount: remainingAmount(selectedClaim) })}
              <span className="font-normal text-ink-muted"> · {interval(selectedClaim)}</span>
            </p>
          ) : null}
          {selectionNotice}
        </div>
      )}

      {selectedClaim && schedule.length > 0 ? (
        <TaskSection
          id={`${titleId}-periods`}
          step={claims.length > 1 ? 2 : undefined}
          title={t("shielded.claimPeriodsLabel", { symbol })}
          trailing={
            selectedClaim.periodIndices.length > 1 ? (
              <div className="flex items-center gap-3">
                <span className="text-xs text-ink-muted">
                  {t("shielded.claimPeriodsHint", { symbol })}
                </span>
                {selectedClaim.periodIndices.every((index) => props.claimPeriods.includes(index)) ? null : (
                  <button
                    type="button"
                    disabled={busy}
                    className="h-8 shrink-0 rounded-lg border border-hairline-strong bg-surface px-2.5 text-[13px] font-semibold text-orange-800 transition-colors hover:bg-surface-alt disabled:opacity-50 dark:text-orange-300"
                    onClick={() => props.onClaimPeriodsChange(selectedClaim.periodIndices)}
                  >
                    {t("shielded.selectAllClaimPeriods", { symbol })}
                  </button>
                )}
              </div>
            ) : undefined
          }
        >
          {dueRows.length > 0 ? (
            <fieldset disabled={busy} className="relative flex min-w-0 flex-col gap-1.5">
              {timeline}
              {dueRows.map((row) => {
                if (row.kind === "dueBacklog") {
                  return (
                    <p
                      key="due-backlog"
                      className="relative ml-10 rounded-xl bg-surface-alt px-3.5 py-2 text-xs leading-relaxed text-ink-muted"
                    >
                      {t("shielded.claimDueBacklog", {
                        symbol,
                        periods: String(row.periods),
                        batch: selectedClaim.periodIndices.length,
                      })}
                    </p>
                  );
                }
                const checked = props.claimPeriods.includes(row.index);
                const label = periodLabel(row.period);
                return (
                  <label
                    key={row.index}
                    className="relative flex cursor-pointer items-center gap-2.5"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center">
                      <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-surface ring-4 ring-surface">
                        <input
                          type="checkbox"
                          aria-label={label}
                          className={`${CHOICE_INPUT} h-[18px] w-[18px] rounded`}
                          checked={checked}
                          onChange={(event) => toggle(row.index, event.target.checked)}
                        />
                      </span>
                    </span>
                    <span
                      className={`flex min-h-[54px] min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-xl border-[1.5px] px-3.5 py-2 ${
                        checked
                          ? "border-orange-300 bg-orange-50 dark:border-orange-400/50 dark:bg-orange-400/10"
                          : "border-hairline bg-surface"
                      }`}
                    >
                      <span className="text-sm font-semibold tabular-nums text-ink">{label}</span>
                      {row.dueAt !== undefined ? (
                        <span className="text-xs tabular-nums text-ink-muted">
                          {t("shielded.claimPeriodDue", { symbol, date: date(row.dueAt) })}
                        </span>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ) : null}
          {/* What comes later is worth reading first only when nothing can be claimed yet. */}
          {laterRows.length > 0 ? (
            <details key={selectedClaim.handle} open={dueRows.length === 0} className="min-w-0">
              <summary className="w-fit cursor-pointer rounded-md py-1.5 text-[13px] font-medium text-ink-muted hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/40">
                {t("shielded.upcomingPeriods", { symbol, periods: selectedClaim.futurePeriods })}
              </summary>
              <div className="relative mt-2 flex flex-col gap-1.5">
                {timeline}
                {laterRows.map((row) =>
                  row.kind === "upcoming" ? (
                    <div
                      key={String(row.period)}
                      className="relative flex items-center gap-2.5"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center"
                      >
                        <span className="h-3 w-3 rounded-full border-2 border-hairline-strong bg-surface ring-4 ring-surface" />
                      </span>
                      <span className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-xl bg-surface-alt px-3.5 py-1.5">
                        <span className="text-sm tabular-nums text-ink/80">
                          {periodLabel(row.period)}
                        </span>
                        <span className="text-xs tabular-nums text-ink-muted">
                          {t("shielded.claimPeriodDue", { symbol, date: date(row.dueAt) })}
                        </span>
                      </span>
                    </div>
                  ) : (
                    <div key="gap" aria-hidden="true" className="flex items-center gap-2.5 py-0.5">
                      <span className="flex w-8 shrink-0 justify-center text-ink-subtle">⋯</span>
                    </div>
                  ),
                )}
              </div>
            </details>
          ) : null}
        </TaskSection>
      ) : null}
    </>
  );
}
