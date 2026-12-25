import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Fingerprint,
  CalendarDays,
  KeyRound,
  LockKeyhole,
  LockOpen,
  Plus,
  QrCode,
  RefreshCw,
  Settings2,
} from "lucide-react";
import type { ShieldedKeySlot } from "../../../shared/workers/shieldedAssetWorkerTypes";
import { CopyIconButton } from "../../../shared/ui";
import { CHOICE_INPUT, shortHex } from "./inheritanceControls";

export type ShieldedIndependentKeyFlow = "restore" | "create" | "backup";

export type ShieldedOverviewWallet = {
  slot: ShieldedKeySlot;
  unlocked: boolean;
  available: string;
  budget: string;
  /** Only an actual balance recovery marks a wallet as loading or updating. */
  balanceState?: "loading" | "updating";
  /** The wallet every deposit, spend and claim uses. */
  current: boolean;
  /**
   * Its selector is checked only while the loaded independent key is the pinned one, so a
   * replacement key has to be accepted by choosing the wallet again.
   */
  checked: boolean;
  /** The independent key this wallet is pinned to, which a replacement key never takes over. */
  fingerprint?: string;
};

export type ShieldedWalletSheetState =
  | { kind: "receiveCode" | "fundReceiveCredential"; slot: ShieldedKeySlot }
  | { kind: "keys"; flow: ShieldedIndependentKeyFlow };

const WALLET_ICON = { identity: Fingerprint, independent: KeyRound } as const;

const INDEPENDENT_KEY_ACTIONS = {
  restore: { icon: LockOpen, label: "restoreTitle", short: "restoreShort" },
  create: { icon: Plus, label: "createTitle", short: "createShort" },
} as const;

const WALLET_ACTION =
  "relative z-20 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium transition-colors hover:bg-surface-alt focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8";

type WalletActionProps = {
  busy: boolean;
  onReceiveCode: (slot: ShieldedKeySlot) => void;
  onReceiveBudget: (slot: ShieldedKeySlot) => void;
  onOpenIndependentKey: (flow: ShieldedIndependentKeyFlow) => void;
  /** The wallet sheet that is open, so its trigger reports that it is expanded. */
  openSheet: ShieldedWalletSheetState | null;
};

/** What a wallet holds, once it has been read. */
function WalletBalances({
  wallet,
  symbol,
  spread = false,
}: {
  wallet: ShieldedOverviewWallet;
  symbol: string;
  /** Push the two balances to the card's edges. */
  spread?: boolean;
}) {
  const { t } = useTranslation();
  const long = wallet.available.length > 14 || wallet.budget.length > 14;
  return (
    <div className="min-w-0">
      <dl
        aria-busy={wallet.balanceState ? true : undefined}
        className={`flex min-w-0 gap-x-10 gap-y-3 ${
          long ? "flex-col" : `flex-wrap items-end ${spread ? "justify-between" : ""}`
        }`}
      >
        <div className="min-w-0">
          <dt className="text-xs text-ink-muted">{t("shielded.balanceAmount", { symbol })}</dt>
          <dd className="mt-1.5 flex min-w-0 flex-wrap items-baseline gap-x-1.5 tabular-nums">
            <span
              className={`min-w-0 break-all font-display font-bold leading-none text-ink ${
                long ? "text-2xl sm:text-3xl" : "text-[34px] sm:text-[40px]"
              }`}
            >
              {wallet.available}
            </span>
            {wallet.available !== "—" ? (
              <span className="text-[13px] text-ink-muted">{symbol}</span>
            ) : null}
          </dd>
        </div>
        <div className={`min-w-0 ${spread && !long ? "text-right" : ""}`}>
          <dt className="text-xs text-ink-muted">{t("shielded.budgetAmount", { symbol })}</dt>
          <dd
            className={`mt-1.5 flex min-w-0 flex-wrap items-baseline gap-x-1 tabular-nums ${
              spread && !long ? "justify-end" : ""
            }`}
          >
            <span className="min-w-0 break-all font-display text-[22px] font-bold leading-none text-ink/80">
              {wallet.budget}
            </span>
            {wallet.budget !== "—" ? (
              <span className="text-xs text-ink-muted">{symbol}</span>
            ) : null}
          </dd>
        </div>
      </dl>
      <div className="mt-2 min-h-4 text-xs leading-4 text-ink-muted">
        {wallet.balanceState ? (
          <span role="status">
            {t(
              wallet.balanceState === "loading"
                ? "shielded.publicStateSync.balanceLoading"
                : "shielded.publicStateSync.balanceUpdating",
            )}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Ways to be paid into an unlocked wallet, and its key when it has one of its own. */
function WalletReceiveActions({
  slot,
  symbol,
  busy,
  onReceiveCode,
  onReceiveBudget,
  onOpenIndependentKey,
  openSheet,
}: WalletActionProps & { slot: ShieldedKeySlot; symbol: string }) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`shielded.walletKeys.${key}`);
  const identity = slot === "identity";
  const action = `${WALLET_ACTION} text-ink/80 hover:text-ink`;
  return (
    <>
      <button
        type="button"
        className={action}
        disabled={busy}
        aria-expanded={openSheet?.kind === "receiveCode" && openSheet.slot === slot}
        aria-label={tr(identity ? "identityReceiveCode" : "independentKeyReceiveCode")}
        onClick={() => onReceiveCode(slot)}
      >
        <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
        {t("shielded.actions.receiveCode", { symbol })}
      </button>
      <button
        type="button"
        className={action}
        disabled={busy}
        aria-expanded={openSheet?.kind === "fundReceiveCredential" && openSheet.slot === slot}
        aria-label={tr(
          identity ? "identityFundReceiveCredential" : "independentKeyFundReceiveCredential",
        )}
        onClick={() => onReceiveBudget(slot)}
      >
        <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
        {tr("receiveBudget")}
      </button>
      {identity ? null : (
        <button
          type="button"
          className={action}
          disabled={busy}
          aria-expanded={openSheet?.kind === "keys"}
          aria-label={tr("keySettings")}
          onClick={() => onOpenIndependentKey("backup")}
        >
          <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
          {tr("keySettings")}
        </button>
      )}
    </>
  );
}

/** Unlock or create the independent key; its backup steps belong to key management. */
function KeySetupActions({
  busy,
  onOpenIndependentKey,
  openSheet,
  short = false,
}: Pick<WalletActionProps, "busy" | "onOpenIndependentKey" | "openSheet"> & {
  /** Beside text that already names the key, the labels leave it out. */
  short?: boolean;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`shielded.walletKeys.${key}`);
  return (
    <div className={`flex min-w-0 flex-wrap gap-1 ${short ? "-mr-2" : "-ml-2"}`}>
      {(["restore", "create"] as const).map((flow) => {
        const { icon: Icon, label, short: shortLabel } = INDEPENDENT_KEY_ACTIONS[flow];
        return (
          <button
            key={flow}
            type="button"
            className={`${WALLET_ACTION} text-orange-700 hover:text-orange-800 dark:text-orange-300 dark:hover:text-orange-200`}
            disabled={busy}
            aria-expanded={openSheet?.kind === "keys" && openSheet.flow === flow}
            aria-label={short ? tr(label) : undefined}
            onClick={() => onOpenIndependentKey(flow)}
          >
            <Icon className={`h-3.5 w-3.5 ${short ? "max-sm:hidden" : ""}`} aria-hidden="true" />
            {tr(short ? shortLabel : label)}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The unlocked person, the asset in use and their private balances. One usable wallet leaves
 * nothing to choose, so the independent key waits on a single line until it is set up; then
 * both wallets stand side by side and one of them is current.
 */
export function ShieldedAssetOverview({
  person,
  assetControls,
  syncStatus,
  symbol,
  busy,
  onRecover,
  onLock,
  wallets,
  selectionDisabled,
  onSelectWallet,
  independentKeyState,
  onReceiveCode,
  onReceiveBudget,
  onOpenIndependentKey,
  openSheet,
  footer,
}: WalletActionProps & {
  person: {
    name: string;
    /** Initials for a person; a independent-key-only session shows the key glyph instead. */
    avatar?: string;
    hash: string;
    hashLabel: string;
    copyLabel: string;
    onCopy: () => void;
    /** The identity protocol of the open wallet, when the frontend supports several. */
    protocol?: string;
  };
  assetControls?: ReactNode;
  syncStatus?: ReactNode;
  symbol: string;
  onRecover: () => void;
  onLock: () => void;
  wallets: readonly ShieldedOverviewWallet[];
  selectionDisabled: boolean;
  onSelectWallet: (slot: ShieldedKeySlot) => void;
  /**
   * Until setup is completed, only unlocking or creating the key is offered.
   * Intermediate backup steps belong to key management, not the overview.
   */
  independentKeyState: "ready" | "setup";
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`shielded.walletKeys.${key}`);
  const selectionName = useId();
  const tabsId = useId();
  // Mobile tabs and desktop wallet cards choose the wallet used by the task below.
  const currentWallet = wallets.find((wallet) => wallet.current) ?? wallets[0];
  const shown = currentWallet?.slot;
  const soleWallet =
    shown === "identity" && currentWallet.unlocked && independentKeyState !== "ready"
      ? currentWallet
      : undefined;
  const walletActions = { busy, onReceiveCode, onReceiveBudget, onOpenIndependentKey, openSheet };
  const activateWallet = (wallet: ShieldedOverviewWallet) => {
    // Clicking the current tab preserves the draft. A replacement independent key
    // still requires an explicit selection, even when its slot is already current.
    if (!selectionDisabled && !wallet.checked) onSelectWallet(wallet.slot);
  };
  const walletTitle = (slot: ShieldedKeySlot) =>
    tr(slot === "identity" ? "identityCredentials" : "independentKey");
  const utility =
    "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-alt hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-50";
  return (
    <section aria-label={t("shielded.balanceTitle", { symbol })} className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-3 pb-4 sm:gap-x-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-orange-100 text-[13px] font-semibold text-orange-700 dark:bg-orange-400/15 dark:text-orange-300"
          >
            {person.avatar ? person.avatar : <KeyRound className="h-4 w-4" />}
          </span>
          <div className="min-w-0">
            <p
              className="truncate text-[15px] font-semibold leading-snug text-ink"
              title={person.name}
            >
              {person.name}
            </p>
            <div className="flex min-w-0 items-center gap-1 text-xs text-ink-muted sm:gap-1.5">
              <span className="shrink-0">{person.hashLabel}</span>
              <code className="min-w-0 truncate font-mono text-ink/80" title={person.hash}>
                <span className="sm:hidden">{shortHex(person.hash, 6, 4)}</span>
                <span className="max-sm:hidden">{shortHex(person.hash)}</span>
              </code>
              <CopyIconButton size="xs" label={person.copyLabel} onClick={person.onCopy} />
              {person.protocol ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">{person.protocol}</span>
                </>
              ) : null}
            </div>
          </div>
        </div>
        {/* The status fills free space on this line, so nothing below moves as it comes and goes. */}
        {assetControls || syncStatus ? (
          <div className="order-last flex min-w-0 basis-full items-center gap-2 sm:order-none sm:basis-auto sm:flex-row-reverse">
            {assetControls ? <div className="min-w-0">{assetControls}</div> : null}
            {syncStatus ? <div className="ml-auto min-w-0">{syncStatus}</div> : null}
          </div>
        ) : null}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            className={utility}
            disabled={busy}
            aria-label={t("shielded.actions.recover", { symbol })}
            title={t("shielded.actions.recover", { symbol })}
            onClick={onRecover}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface-alt focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/30 sm:border sm:border-hairline-strong sm:bg-surface sm:px-3"
            onClick={onLock}
          >
            <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{t("shielded.lock", { symbol })}</span>
          </button>
        </div>
      </div>
      {soleWallet ? (
        <div className="space-y-2.5">
          <div
            role="group"
            aria-label={walletTitle(soleWallet.slot)}
            className="flex min-w-0 flex-col gap-3 rounded-[14px] border border-hairline bg-surface px-4 pb-3 pt-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-x-8 sm:px-5 sm:pb-3.5 sm:pt-[18px]"
          >
            <WalletBalances wallet={soleWallet} symbol={symbol} />
            <div className="-ml-2 flex flex-wrap gap-1 border-t border-hairline/70 pt-2.5 sm:border-0 sm:pb-2 sm:pt-0">
              <WalletReceiveActions slot={soleWallet.slot} symbol={symbol} {...walletActions} />
            </div>
          </div>
          <div
            role="group"
            aria-label={walletTitle("independent")}
            className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 sm:gap-x-4 sm:px-5"
          >
            {/* A phone names the wallet only; what it is for is explained where a key is created. */}
            <p className="min-w-0 text-[13px] leading-relaxed text-ink-muted">
              <KeyRound className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
              <span className="sm:hidden">{tr("independentKeyWallet")}</span>
              <span className="max-sm:hidden">{tr("independentKeyPurpose")}</span>
            </p>
            <KeySetupActions {...walletActions} short />
          </div>
        </div>
      ) : (
        <>
          <div
            role="tablist"
            aria-label={tr("walletBalances")}
            className="flex overflow-hidden rounded-t-[14px] border-x-[1.5px] border-t-[1.5px] border-b border-hairline bg-surface sm:hidden"
          >
            {wallets.map((wallet, index) => {
              const selected = wallet.slot === shown;
              const Icon = WALLET_ICON[wallet.slot];
              return (
                <button
                  key={wallet.slot}
                  type="button"
                  role="tab"
                  id={`${tabsId}-${wallet.slot}-tab`}
                  aria-selected={selected}
                  aria-controls={`${tabsId}-${wallet.slot}`}
                  tabIndex={selected ? 0 : -1}
                  disabled={selectionDisabled}
                  className={`relative flex min-h-[52px] min-w-0 flex-1 basis-0 items-center justify-center gap-1.5 px-2 text-[13px] transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50 ${
                    selected
                      ? "font-semibold text-orange-700 dark:text-orange-300"
                      : "font-medium text-ink-muted hover:bg-surface-alt hover:text-ink"
                  }`}
                  onClick={() => activateWallet(wallet)}
                  onKeyDown={(event) => {
                    if (selectionDisabled) return;
                    let nextIndex: number;
                    switch (event.key) {
                      case "ArrowLeft":
                        nextIndex = (index - 1 + wallets.length) % wallets.length;
                        break;
                      case "ArrowRight":
                        nextIndex = (index + 1) % wallets.length;
                        break;
                      case "Home":
                        nextIndex = 0;
                        break;
                      case "End":
                        nextIndex = wallets.length - 1;
                        break;
                      default:
                        return;
                    }
                    event.preventDefault();
                    const next = wallets[nextIndex];
                    activateWallet(next);
                    document.getElementById(`${tabsId}-${next.slot}-tab`)?.focus();
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0 max-[379px]:hidden" aria-hidden="true" />
                  <span className="truncate">{walletTitle(wallet.slot)}</span>
                  {selected ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-1/2 h-[3px] w-9 -translate-x-1/2 rounded-full bg-orange-600 dark:bg-primary"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
          <div
            role="radiogroup"
            aria-label={tr("walletBalances")}
            className="sm:grid sm:grid-cols-2 sm:gap-4"
          >
            {wallets.map((wallet) => {
              const title = walletTitle(wallet.slot);
              const Icon = WALLET_ICON[wallet.slot];
              const selectionId = `${selectionName}-${wallet.slot}`;
              const needsKeySetup =
                wallet.slot === "independent" && independentKeyState !== "ready";
              const usable = wallet.unlocked && !needsKeySetup;
              return (
                <div
                  key={wallet.slot}
                  id={`${tabsId}-${wallet.slot}`}
                  role="group"
                  aria-label={title}
                  className={`relative flex min-w-0 flex-col gap-5 rounded-b-[14px] border-x-[1.5px] border-b-[1.5px] border-hairline bg-surface px-4 pb-3 pt-4 transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-primary/40 sm:rounded-[14px] sm:border-[1.5px] sm:px-5 sm:pt-[18px] ${
                    wallet.slot === shown ? "" : "max-sm:hidden"
                  } ${selectionDisabled ? "sm:cursor-not-allowed" : "sm:cursor-pointer"} ${
                    wallet.checked
                      ? "sm:border-orange-400 sm:bg-orange-50/60 sm:dark:border-orange-400/70 sm:dark:bg-orange-400/[0.06]"
                      : selectionDisabled
                        ? ""
                        : "sm:hover:border-orange-300 sm:hover:bg-surface-alt sm:dark:hover:border-orange-400/50"
                  }`}
                >
                  <label
                    htmlFor={selectionId}
                    className={`absolute inset-0 z-10 hidden rounded-[inherit] sm:block ${selectionDisabled ? "cursor-not-allowed" : "cursor-pointer"}`}
                  >
                    <span className="sr-only">{title}</span>
                  </label>
                  <div
                    className={`space-y-2 ${usable && !wallet.fingerprint ? "max-sm:hidden" : ""}`}
                  >
                    <div className="hidden min-h-7 min-w-0 items-center gap-3 sm:flex">
                      <span className="min-w-0 flex-1">
                        <span
                          className={`flex items-center gap-2 text-[15px] font-semibold ${
                            wallet.checked ? "text-orange-700 dark:text-orange-300" : "text-ink"
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          {title}
                        </span>
                      </span>
                      {wallet.current ? (
                        <span className="sr-only">{tr("currentWallet")}</span>
                      ) : null}
                      <input
                        id={selectionId}
                        type="radio"
                        name={selectionName}
                        value={wallet.slot}
                        className={`${CHOICE_INPUT} h-[18px] w-[18px]`}
                        checked={wallet.checked}
                        disabled={selectionDisabled}
                        onChange={() => activateWallet(wallet)}
                        aria-label={title}
                      />
                    </div>
                    {usable ? null : (
                      <p className="text-[13px] leading-relaxed text-ink-muted">
                        {tr(needsKeySetup ? "walletNeedsKey" : "walletNeedsIdentity")}
                      </p>
                    )}
                    {needsKeySetup ? <KeySetupActions {...walletActions} /> : null}
                    {wallet.fingerprint ? (
                      <details className="relative z-20 min-w-0 text-xs text-ink-muted">
                        <summary className="cursor-pointer font-medium text-ink/80 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/40">
                          {tr("keyDetails")}
                        </summary>
                        <p className="mt-2 flex min-w-0 items-center gap-1.5">
                          <span className="shrink-0">{tr("keyFingerprint")}</span>
                          <code
                            className="min-w-0 truncate font-mono text-ink/80"
                            title={wallet.fingerprint}
                          >
                            {shortHex(wallet.fingerprint)}
                          </code>
                        </p>
                      </details>
                    ) : null}
                  </div>
                  {usable ? (
                    <>
                      <div className="mt-auto min-w-0">
                        <WalletBalances wallet={wallet} symbol={symbol} spread />
                      </div>
                      <div className="flex flex-wrap gap-1 border-t border-hairline/70 pt-2.5">
                        <WalletReceiveActions
                          slot={wallet.slot}
                          symbol={symbol}
                          {...walletActions}
                        />
                      </div>
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      )}
      {footer ? <div className="pt-3 text-xs">{footer}</div> : null}
    </section>
  );
}
