import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { buildTimeline, TransactionTimeline } from "../../../shared/ui/TransactionTimeline";

export type ShieldedProgressStage =
  | "preparing"
  | "proving"
  | "checkingGas"
  | "submitting"
  | "confirming";

export type ShieldedProgressActivity = "working" | "awaiting";

/** The stages a pool action reports while it is proven and sent. */
export const SHIELDED_ACTION_STAGES = [
  "preparing",
  "proving",
  "checkingGas",
  "submitting",
  "confirming",
] as const;
/** An ERC-20 approval is only sent and confirmed. */
export const SHIELDED_APPROVAL_STAGES = ["submitting", "confirming"] as const;

const CARD_SHADOW =
  "shadow-[0_1px_2px_rgba(15,23,42,0.04),0_18px_40px_-26px_rgba(15,23,42,0.22)] dark:shadow-none";
/** The same card once the app leaves its phone layout, where a compact receipt stops being a bar. */
const WIDE_CARD =
  "md:gap-5 md:rounded-[20px] md:border md:p-6 md:shadow-[0_1px_2px_rgba(15,23,42,0.04),0_18px_40px_-26px_rgba(15,23,42,0.22)] md:dark:shadow-none";
/** Beside the form the receipt stays in view below the sticky site header. */
const STICKY_TOP = "md:top-[calc(var(--app-header-h)+1.5rem)]";

/**
 * The live result of the task beside its form. On a phone a compact receipt
 * becomes a bar pinned above the status bar, keeping its total and action in reach.
 * An idle one has nothing to confirm yet, so there it follows the form instead of covering it.
 */
export function ShieldedTaskReceipt({
  label,
  compact = false,
  idle = false,
  wide = false,
  headline,
  details,
  notices,
  action,
}: {
  label: string;
  /** Pin to the bottom of a phone screen and leave the details to wider screens. */
  compact?: boolean;
  /** No amount to confirm yet. */
  idle?: boolean;
  /** The wider column a transfer's step plan takes, beside a narrower form. */
  wide?: boolean;
  headline: ReactNode;
  details?: ReactNode;
  notices?: ReactNode;
  action?: ReactNode;
}) {
  const waiting = compact && idle;
  return (
    <aside
      aria-label={label}
      className={`min-w-0 ${wide ? "flex-[1_1_23.75rem]" : "flex-[1_1_21rem]"} ${
        compact && !waiting
          ? `sticky bottom-[var(--app-statusbar-h)] z-20 -mx-4 sm:-mx-6 md:bottom-auto md:mx-0 ${STICKY_TOP}`
          : `md:sticky ${STICKY_TOP}`
      }`}
    >
      <div
        className={`flex flex-col border-hairline ${
          !compact
            ? `gap-5 rounded-[20px] border bg-surface p-5 sm:p-6 ${CARD_SHADOW}`
            : waiting
              ? `gap-3 md:bg-surface ${WIDE_CARD}`
              : `gap-3 border-t bg-surface px-4 pb-4 pt-3.5 shadow-[0_-12px_28px_-20px_rgba(15,23,42,0.3)] sm:px-6 ${WIDE_CARD}`
        }`}
      >
        {waiting ? <div className="hidden md:block">{headline}</div> : headline}
        {details ? (
          <div className={`flex-col gap-5 empty:hidden! ${compact ? "hidden md:flex" : "flex"}`}>
            {details}
          </div>
        ) : null}
        {notices}
        {action}
      </div>
    </aside>
  );
}

/** The amount the task moves, with what it means beneath it. */
export function ReceiptHeadline({
  value,
  symbol,
  caption,
  sub,
  muted = false,
  compact = false,
}: {
  value: string;
  symbol: string;
  caption?: ReactNode;
  sub?: ReactNode;
  muted?: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={
        compact
          ? "flex flex-row-reverse items-end justify-between gap-3 md:flex-col md:items-stretch md:justify-start md:gap-2"
          : "flex flex-col gap-2"
      }
    >
      <p className="flex shrink-0 flex-wrap items-baseline gap-x-2">
        <span
          className={`font-display font-extrabold leading-none tracking-[-0.01em] tabular-nums ${
            muted ? "text-ink-subtle" : "text-ink"
          } ${compact ? "text-[34px] md:text-[52px]" : "text-[44px] sm:text-[52px]"}`}
        >
          {value}
        </span>
        <span className="text-sm font-medium text-ink-muted">{symbol}</span>
      </p>
      {caption || sub ? (
        <div className="min-w-0 space-y-1">
          {caption ? <p className="text-sm leading-normal text-ink/80">{caption}</p> : null}
          {sub ? <p className="text-[13px] text-ink-muted">{sub}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Only what is known so far; a row without a value waits for it. */
export function ReceiptRows({ rows }: { rows: readonly { label: string; value: ReactNode }[] }) {
  const known = rows.filter((row) => row.value !== undefined);
  if (!known.length) return null;
  return (
    <dl className="flex flex-col gap-2.5 border-t border-hairline/70 pt-4 text-[13px]">
      {known.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-4">
          <dt className="shrink-0 text-ink-muted">{row.label}</dt>
          <dd className="min-w-0 break-words text-right font-medium tabular-nums text-ink">
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type ShieldedPeriodSegment = "next" | "funded" | "selected" | "claimable" | "upcoming";

const SEGMENT_CLASS: Record<ShieldedPeriodSegment, string> = {
  next: "bg-primary",
  funded: "bg-orange-200 dark:bg-orange-400/30",
  selected: "bg-primary",
  claimable: "bg-orange-300 dark:bg-orange-400/45",
  upcoming: "bg-surface-muted",
};

/** One segment per period; colours differ in lightness, so they read without hue. */
export function ShieldedPeriodBar({
  segments,
  more,
}: {
  segments: readonly ShieldedPeriodSegment[];
  more?: number;
}) {
  return (
    <div aria-hidden="true" className="flex items-center gap-[3px]">
      {segments.map((segment, index) => (
        <span
          key={index}
          className={`h-5 min-w-0.5 flex-1 rounded-[4px] ${SEGMENT_CLASS[segment]}`}
        />
      ))}
      {more ? <span className="ml-1 text-xs tabular-nums text-ink-muted">+{more}</span> : null}
    </div>
  );
}

/** The proving and sending stages of the step in progress, in order. */
export function ShieldedProgressList({
  stage,
  stages = SHIELDED_ACTION_STAGES,
  activity = stage === "submitting" ? "awaiting" : "working",
}: {
  stage: ShieldedProgressStage | null;
  stages?: readonly ShieldedProgressStage[];
  /** Wallet requests wait for the user and use the shared nonspinning marker. */
  activity?: ShieldedProgressActivity;
}) {
  const { t } = useTranslation();
  return (
    <TransactionTimeline
      label={t("transaction.center")}
      steps={buildTimeline({
        steps: stages.map((item) => ({
          id: item,
          label: t(`shielded.stageLabels.${item}`),
          detail: item === stage && item === "submitting"
            ? t("shielded.stages.submitting")
            : undefined,
        })),
        currentId: stage,
        awaiting: activity === "awaiting",
      })}
    />
  );
}
