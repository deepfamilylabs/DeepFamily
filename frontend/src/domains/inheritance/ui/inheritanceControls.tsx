import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Loader2 } from "lucide-react";
import { MODAL_HINT } from "../../../shared/ui";

type ButtonVariant = "primary" | "secondary";
type ButtonSize = "compact" | "default" | "large" | "hero";

const FILLED_DISABLED =
  "disabled:bg-surface-muted disabled:text-ink-muted disabled:hover:bg-surface-muted";

/** Orange 700 keeps white button text above 4.5:1; the dark theme keeps the brand fill. */
const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: `bg-orange-700 text-white hover:bg-orange-800 focus:ring-orange-700/40 dark:bg-primary dark:text-orange-950 dark:hover:bg-primary-hover ${FILLED_DISABLED}`,
  secondary:
    "border border-hairline-strong bg-surface text-ink hover:bg-surface-alt focus:ring-primary/30 disabled:opacity-50",
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  compact: "h-9 rounded-lg px-3 text-xs",
  default: "h-11 rounded-lg px-5 text-sm",
  large: "h-12 rounded-xl px-5 text-[15px]",
  hero: "h-[52px] rounded-xl px-6 text-[15px]",
};

/** Task fields: one height, radius and focus ring across the inheritance forms. */
export const FIELD_BASE =
  "h-11 w-full min-w-0 rounded-[10px] border border-hairline-strong bg-surface px-3 text-ink placeholder:text-ink-subtle focus:border-primary focus:outline-hidden focus:ring-3 focus:ring-primary/15 disabled:cursor-not-allowed disabled:bg-surface-alt disabled:text-ink-muted";

export const FIELD_INPUT = `${FIELD_BASE} text-[15px] tabular-nums`;

export const FIELD_TEXTAREA =
  "block w-full min-w-0 resize-y break-all rounded-[10px] border border-hairline-strong bg-surface px-3 py-2.5 font-mono text-xs leading-relaxed text-ink placeholder:text-ink-subtle focus:border-primary focus:outline-hidden focus:ring-3 focus:ring-primary/15 disabled:cursor-not-allowed disabled:bg-surface-alt disabled:text-ink-muted";

/**
 * Radios and checkboxes take their checked fill from the text colour (@tailwindcss/forms).
 * The plugin's white unchecked fill would glare in the dark theme, so it follows the surface.
 */
export const CHOICE_INPUT =
  "h-4 w-4 shrink-0 cursor-pointer border-hairline-strong bg-surface text-orange-600 checked:bg-current focus:ring-primary/30 focus:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-60 dark:text-primary";

export const BADGE_ACCENT =
  "inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-800 tabular-nums dark:bg-orange-400/15 dark:text-orange-300";

/** A selectable card or row: selection shows in its border and tint, not colour alone. */
export function choiceCardClass(selected: boolean, disabled = false): string {
  return `rounded-xl border-[1.5px] transition-colors ${
    selected
      ? "border-orange-300 bg-orange-50 dark:border-orange-400/50 dark:bg-orange-400/10"
      : "border-hairline bg-surface hover:border-hairline-strong"
  } ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`;
}

export function PanelButton({
  variant = "secondary",
  size = "default",
  busy = false,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 font-semibold leading-tight transition-colors focus:outline-hidden focus:ring-2 focus:ring-offset-2 ring-offset-surface disabled:cursor-not-allowed ${BUTTON_SIZE[size]} ${BUTTON_VARIANT[variant]} ${className}`}
      aria-busy={busy || undefined}
      {...props}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

/** A quiet way into an option that most people leave alone. */
export function TextAction({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-md text-left text-[13px] font-medium text-orange-700 underline-offset-4 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline dark:text-orange-300 ${className}`}
      {...props}
    />
  );
}

/** The heading of a task form and its one-line explanation. */
export function TaskHeader({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <h2 id={id} className="ui-heading text-lg text-ink">
        {title}
      </h2>
      {description ? <p className="text-sm leading-relaxed text-ink-muted">{description}</p> : null}
      {children}
    </div>
  );
}

/** Why a task cannot start yet, and what to do first, in place of a form that cannot be sent. */
export function TaskEmptyState({
  children,
  hint,
  actions,
}: {
  children: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mt-6 rounded-xl bg-surface-alt px-4 py-5">
      <p role="status" className="text-sm font-medium leading-relaxed text-ink">
        {children}
      </p>
      {hint ? <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">{hint}</p> : null}
      {actions ? <div className="mt-4 flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/**
 * One step of a guided form. Only the open step shows its controls; a finished step
 * keeps one line to check or change. Closed controls stay mounted, so nothing typed is lost.
 */
export function TaskStep({
  id,
  step,
  title,
  summary,
  done,
  open,
  onOpen,
  onContinue,
  alternative,
  children,
}: {
  id: string;
  step: number;
  title: string;
  /** What was chosen, shown once the step is finished and closed. */
  summary?: ReactNode;
  done: boolean;
  open: boolean;
  onOpen: () => void;
  /** Moves on once this step is finished; the last step leaves confirming to the receipt. */
  onContinue?: () => void;
  /** A less common way through this step, beside the button that moves on. */
  alternative?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const finished = done && !open;
  return (
    <div role="group" aria-labelledby={id} className="min-w-0 border-t border-hairline/70">
      <h3>
        <button
          type="button"
          id={`${id}-toggle`}
          aria-expanded={open}
          aria-disabled={open || undefined}
          aria-controls={`${id}-content`}
          onClick={() => {
            if (!open) onOpen();
          }}
          className={`group flex min-h-14 w-full items-center gap-2.5 rounded-lg py-3 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/40 ${
            open ? "cursor-default" : ""
          }`}
        >
          <span
            aria-hidden="true"
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums ${
              finished
                ? "border-success/40 bg-success/10 text-success"
                : open
                  ? "border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-400/50 dark:bg-orange-400/10 dark:text-orange-300"
                  : "border-hairline-strong text-ink-muted"
            }`}
          >
            {finished ? <Check className="h-3.5 w-3.5" /> : step}
          </span>
          {/* A phone gives the summary a line of its own, so what was chosen is never cut short. */}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2.5">
            <span
              id={id}
              className={`ui-heading shrink-0 text-[15px] ${open || finished ? "text-ink" : "text-ink-muted group-hover:text-ink"}`}
            >
              {title}
            </span>
            {finished ? (
              <span className="min-w-0 flex-1 break-words font-sans text-[13px] font-normal leading-normal tracking-normal tabular-nums text-ink-muted sm:truncate sm:text-right">
                {summary}
              </span>
            ) : null}
          </span>
          {finished ? (
            <span className="shrink-0 font-sans text-[13px] font-medium tracking-normal text-orange-700 group-hover:underline dark:text-orange-300">
              {t("shielded.steps.change")}
            </span>
          ) : open ? null : (
            <ChevronDown className="h-4 w-4 shrink-0 text-ink-subtle" aria-hidden="true" />
          )}
        </button>
      </h3>
      <div id={`${id}-content`} hidden={!open} className="flex min-w-0 flex-col gap-3.5 pb-6 pt-1">
        {children}
        {onContinue ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <PanelButton
              variant="primary"
              className="w-full sm:w-auto"
              disabled={!done}
              onClick={onContinue}
            >
              {t("shielded.steps.continue")}
            </PanelButton>
            {alternative}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A numbered part of a task form; the number marks order, the heading names it. */
export function TaskSection({
  id,
  step,
  title,
  trailing,
  children,
}: {
  id: string;
  /** Left out when the form has a single part. */
  step?: number;
  title: string;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="mt-6 flex min-w-0 flex-col gap-3.5 border-t border-hairline/70 pt-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div className="flex items-center gap-2.5">
          {step ? (
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-hairline-strong text-xs font-semibold tabular-nums text-ink/80"
            >
              {step}
            </span>
          ) : null}
          <h3 id={id} className="ui-heading text-[15px] text-ink">
            {title}
          </h3>
        </div>
        {trailing}
      </div>
      {children}
    </div>
  );
}

export function FieldBlock({
  label,
  htmlFor,
  labelId,
  hint,
  error,
  errorId,
  children,
}: {
  label: string;
  htmlFor?: string;
  /** Lets a control that is not a form field, such as a themed select, name itself by this label. */
  labelId?: string;
  hint?: ReactNode;
  error?: string;
  errorId?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label id={labelId} className="block text-[13px] font-medium text-ink/80" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? (
        <p id={errorId} className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className={MODAL_HINT}>{hint}</p>
      ) : null}
    </div>
  );
}

export function SuccessNotice({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-xl border border-success/30 bg-success/5 px-4 py-3 text-sm text-ink"
    >
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
      <div className="min-w-0 space-y-1">{children}</div>
    </div>
  );
}

export function WarningNotice({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-sm leading-relaxed text-ink">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export function shortHex(value: string, head = 10, tail = 8): string {
  return value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
}
