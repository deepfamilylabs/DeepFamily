import { useId, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  CalendarClock,
  ChevronDown,
  HandCoins,
  Inbox,
  MailPlus,
  type LucideProps,
} from "lucide-react";
import type { ShieldedAssetActionRequest } from "../../../shared/workers/shieldedAssetWorkerTypes";

export type ShieldedTask = ShieldedAssetActionRequest["action"] | "writeLetter" | "letterInbox";

type TaskGroup = "wallet" | "inheritance" | "letters";

const GROUPS: readonly { key: TaskGroup; actions: readonly ShieldedTask[] }[] = [
  { key: "wallet", actions: ["shield", "privateTransfer", "unshield"] },
  { key: "inheritance", actions: ["fund", "claim"] },
  { key: "letters", actions: ["writeLetter", "letterInbox"] },
];

const ICONS: Record<ShieldedTask, ComponentType<LucideProps>> = {
  shield: ArrowDownToLine,
  privateTransfer: ArrowLeftRight,
  unshield: ArrowUpFromLine,
  fund: HandCoins,
  claim: CalendarClock,
  writeLetter: MailPlus,
  letterInbox: Inbox,
};

/** Letters open on writing: opening the inbox reads the chain. */
const LETTERS_START: ShieldedTask = "writeLetter";

function CountBadge({
  count,
  corner = false,
}: {
  count: number;
  /** On a phone it sits in the tab's corner and leaves the label its full width. */
  corner?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-orange-700 px-1.5 text-xs font-semibold tabular-nums text-white dark:bg-primary dark:text-orange-950 ${
        corner
          ? "max-lg:absolute max-lg:-top-1.5 max-lg:right-0 max-lg:h-[18px] max-lg:min-w-[18px] max-lg:px-1 max-lg:text-[11px]"
          : ""
      }`}
    >
      {count}
    </span>
  );
}

const FOCUS_RING =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60";

/**
 * Three purposes, and only the current one lists its tasks: a rail that unfolds on wide
 * screens, tabs above a row of chips on a phone. Choosing a purpose opens the task it most
 * likely starts with. The periods that can be claimed now are counted wherever the claim is.
 */
export function ShieldedTaskNavigation({
  action,
  busy,
  symbol,
  claimablePeriods,
  walletStart,
  inheritanceStart,
  onActionChange,
}: {
  action: ShieldedTask;
  busy: boolean;
  symbol: string;
  claimablePeriods: number;
  /** The task each purpose opens with, which depends on what the current wallet holds. */
  walletStart: ShieldedTask;
  inheritanceStart: ShieldedTask;
  onActionChange: (action: ShieldedTask) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const start = { wallet: walletStart, inheritance: inheritanceStart, letters: LETTERS_START };
  return (
    <nav
      aria-label={t("shielded.actionsTitle", { symbol })}
      className="min-w-0 basis-full lg:sticky lg:top-[calc(var(--app-header-h)+1.5rem)] lg:max-w-[13.75rem] lg:flex-[1_1_12.5rem]"
    >
      {/* The current group's tasks follow the three tabs on a phone, and their own heading in the rail. */}
      <div className="grid grid-cols-3 gap-x-1 rounded-[14px] bg-surface-alt p-1 lg:flex lg:flex-col lg:gap-1 lg:bg-transparent lg:p-0">
        {GROUPS.map((group) => {
          const open = group.actions.includes(action);
          const count = group.actions.includes("claim") ? claimablePeriods : 0;
          return (
            <div key={group.key} className="contents lg:block">
              <button
                type="button"
                id={`${id}-${group.key}`}
                aria-expanded={open}
                aria-controls={open ? `${id}-${group.key}-tasks` : undefined}
                aria-describedby={!open && count > 0 ? `${id}-count` : undefined}
                disabled={busy}
                onClick={() => {
                  if (!open) onActionChange(start[group.key]);
                }}
                className={`relative flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-[10px] px-1 text-[13px] transition-colors lg:min-h-11 lg:w-full lg:justify-between lg:px-3 lg:text-sm ${FOCUS_RING} ${
                  open
                    ? "bg-surface font-semibold text-ink shadow-[0_1px_2px_rgba(15,23,42,0.08)] lg:cursor-default lg:bg-transparent lg:shadow-none"
                    : "font-medium text-ink-muted hover:text-ink lg:hover:bg-surface-alt"
                }`}
              >
                <span className="truncate">
                  {group.key === "letters"
                    ? t("shielded.privateLetters.title")
                    : t(`shielded.groups.${group.key}`)}
                </span>
                {!open && count > 0 ? (
                  <CountBadge count={count} corner />
                ) : (
                  <ChevronDown
                    aria-hidden="true"
                    className={`hidden h-4 w-4 shrink-0 text-ink-subtle lg:block ${open ? "" : "-rotate-90"}`}
                  />
                )}
              </button>
              {open ? (
                <div
                  id={`${id}-${group.key}-tasks`}
                  role="group"
                  aria-labelledby={`${id}-${group.key}`}
                  className="order-last col-span-3 flex gap-1 px-0.5 pb-0.5 pt-1.5 lg:mb-1 lg:ml-3 lg:flex-col lg:gap-0.5 lg:border-l lg:border-hairline lg:p-0 lg:pl-2"
                >
                  {group.actions.map((item) => {
                    const Icon = ICONS[item];
                    const active = item === action;
                    const claims = item === "claim" ? claimablePeriods : 0;
                    return (
                      <button
                        key={item}
                        type="button"
                        aria-current={active ? "true" : undefined}
                        aria-describedby={claims > 0 ? `${id}-count` : undefined}
                        disabled={busy}
                        onClick={() => onActionChange(item)}
                        className={`inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-1 text-sm transition-colors lg:flex-none lg:justify-start lg:gap-2.5 lg:px-3 ${FOCUS_RING} ${
                          active
                            ? "bg-orange-100 font-semibold text-orange-800 lg:bg-orange-50 dark:bg-orange-400/10 dark:text-orange-300"
                            : "font-medium text-ink/80 hover:bg-surface hover:text-ink lg:hover:bg-surface-alt"
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 shrink-0 lg:h-[18px] lg:w-[18px] ${
                            active ? "text-orange-600 dark:text-orange-300" : "text-ink-muted"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate lg:flex-1 lg:text-left">
                          {item === "writeLetter"
                            ? t("shielded.privateLetters.write")
                            : item === "letterInbox"
                              ? t("shielded.privateLetters.inbox")
                              : t(`shielded.actions.${item}`, { symbol })}
                        </span>
                        {claims > 0 ? <CountBadge count={claims} /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {claimablePeriods > 0 ? (
        <span id={`${id}-count`} hidden>
          {`${t("shielded.claimPeriodsLabel", { symbol })} ${claimablePeriods}`}
        </span>
      ) : null}
    </nav>
  );
}
