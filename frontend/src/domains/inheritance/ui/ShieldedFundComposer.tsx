import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type {
  ShieldedFundingEntry,
  ShieldedPolicySummary,
  ShieldedWalletSummary,
} from "../../../shared/workers/shieldedAssetWorkerTypes";
import { ThemedSelect } from "../../../shared/ui/ThemedSelect";
import { parseShieldedPeriodDays } from "../model/shieldedBudgetPeriod";
import { formatShieldedAmount } from "../model/shieldedDisplay";
import {
  SHIELDED_FUNDING_ENTRY_KEYS as ENTRY_KEYS,
  SHIELDED_PERIOD_DAY_PRESETS,
  type ShieldedFundingHeir,
} from "../model/shieldedFundingOptions";
import type { ShieldedRecipientCredentialsFormHandle } from "./ShieldedRecipientCredentialsForm";
import type { FindShieldedIdentities } from "./ShieldedIdentityChoice";
import {
  ShieldedReceiveCodeInput,
  ShieldedRecipientChip,
  ShieldedRecipientInput,
  type ShieldedRecipientInputMethod,
} from "./ShieldedWalletActions";
import {
  BADGE_ACCENT,
  CHOICE_INPUT,
  FIELD_INPUT,
  FieldBlock,
  PanelButton,
  TaskHeader,
  TaskStep,
  TextAction,
  WarningNotice,
  choiceCardClass,
  shortHex,
} from "./inheritanceControls";

/** The recommended entry comes first; the others unfold beneath it. */
const ENTRIES = ["privateIndependent", "privateConvenient", "public"] as const;

const STEPS = ["child", "rule", "entry"] as const;
type FundStep = (typeof STEPS)[number];

/** Whose direct children qualify: the unlocked identity, or another person looked up by hash. */
export type ShieldedFundingParentChoice = "self" | "other";

export interface ShieldedFundComposerProps {
  titleId: string;
  symbol: string;
  decimals: number;
  busy: boolean;
  wallet: ShieldedWalletSummary | null;
  /** Independent-key credentials can be unlocked while the identity proof suite is unavailable. */
  identityReady: boolean;
  heirs: readonly ShieldedFundingHeir[];
  parentChoice: ShieldedFundingParentChoice;
  onParentChoiceChange: (value: ShieldedFundingParentChoice) => void;
  otherParentInput: string;
  onOtherParentInputChange: (value: string) => void;
  onOtherParentLookup: () => void;
  /** The looked-up person's public records are loaded for the other-parent choice. */
  otherParentLoaded: boolean;
  otherParentError?: string;
  /** The chosen parent's versions; the wallet's own family supplies "myself". */
  parentVersions: readonly number[];
  /** Existing arrangements that can fund the chosen child. */
  policies: readonly ShieldedPolicySummary[];
  /** The entry in effect: an existing heir keeps the entry and key it was first funded with. */
  entry: ShieldedFundingEntry;
  templateHandle?: string;
  onEntryChange: (value: ShieldedFundingEntry) => void;
  policyHandle: string;
  onPolicyChange: (value: string) => void;
  /** The arrangement in one line, once its amount, interval and periods are valid. */
  ruleSummary?: string;
  /** The parent version in effect: the arrangement's own, or the one chosen here. */
  rootVersion: string;
  onRootVersionChange: (value: string) => void;
  personHash: string;
  onPersonHashChange: (value: string) => void;
  amount: string;
  onAmountChange: (value: string) => void;
  periodDays: string;
  onPeriodDaysChange: (value: string) => void;
  periods: string;
  onPeriodsChange: (value: string) => void;
  /** The entry needs nothing more: it is public, or the child's credential is verified. */
  entryReady: boolean;
  code: string;
  onCodeChange: (value: string) => void;
  codeError?: string;
  /** The verified receive code belongs to the chosen child and uses the chosen key. */
  recipientMatches: boolean;
  recipientMismatch: boolean;
  recipientInputMethod: ShieldedRecipientInputMethod;
  onRecipientInputMethodChange: (value: ShieldedRecipientInputMethod) => void;
  recipientFormRef: RefObject<ShieldedRecipientCredentialsFormHandle>;
  findRecipientIdentities: FindShieldedIdentities;
  onGenerateRecipientCode: (identitySuiteId: number, expectedPersonHash?: string) => void;
  /** The chosen parent's label, used to name existing arrangements. */
  parentLabel?: string;
}

/** Whom to fund, then how much, then how: one step at a time, each finished step on one line. */
export function ShieldedFundComposer(props: ShieldedFundComposerProps) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`shielded.walletKeys.${key}`);
  const { symbol, decimals, busy, wallet, titleId } = props;
  const versionLabelId = useId();
  const parentInputId = useId();
  const parentErrorId = useId();
  const periodLabelId = useId();
  const periodErrorId = useId();
  const [customPeriodDays, setCustomPeriodDays] = useState(
    !SHIELDED_PERIOD_DAY_PRESETS.some((days) => String(days) === props.periodDays),
  );
  const [entriesOpen, setEntriesOpen] = useState(false);
  const selectedPolicy = props.policies.find((policy) => policy.handle === props.policyHandle);
  let periodDaysError: string | undefined;
  if (!selectedPolicy && customPeriodDays) {
    try {
      parseShieldedPeriodDays(props.periodDays);
    } catch {
      periodDaysError = t("shielded.periodDaysInvalid", { symbol });
    }
  }
  const otherParent = props.parentChoice === "other";
  // The wallet's family records describe only the unlocked identity.
  const familyUnavailable = !otherParent && wallet?.familyRecordsAvailable === false;
  const awaitingParent = otherParent && !props.otherParentLoaded;
  const fixed = !!props.templateHandle;
  const heirIndex = props.heirs.findIndex(
    (heir) => heir.personHash.toLowerCase() === props.personHash.toLowerCase(),
  );
  const heir = heirIndex >= 0 ? props.heirs[heirIndex] : undefined;
  const heirName = heir
    ? (heir.label ?? t("shielded.recipientPicker.childFallback", { index: heirIndex + 1 }))
    : shortHex(props.personHash);
  const placeholder =
    familyUnavailable || awaitingParent
      ? null
      : !wallet
        ? t("shielded.recipientPicker.loading")
        : props.parentVersions.length === 0
          ? t(otherParent ? "shielded.fundingParentNotFound" : "shielded.fundingParentMissing")
          : props.rootVersion && props.heirs.length === 0
            ? t("shielded.recipientPicker.emptyChildren")
            : null;
  const verification = props.recipientMatches ? (
    <ShieldedRecipientChip>
      {t("shielded.recipientTarget", { symbol, identity: heirName })}
    </ShieldedRecipientChip>
  ) : null;
  const codeError =
    props.codeError ??
    (props.recipientMismatch ? t("shielded.recipientMismatch", { symbol }) : undefined);

  const done: Record<FundStep, boolean> = {
    child: !!heir,
    rule: !!props.ruleSummary,
    entry: props.entryReady,
  };
  // Coming back to a draft opens what it still needs.
  const [openStep, setOpenStep] = useState<FundStep>(
    () => STEPS.find((step) => !done[step]) ?? "entry",
  );
  // A refresh can end a child's eligibility; the first step then has to be done again.
  const childMissing = !!wallet && !heir;
  useEffect(() => {
    if (childMissing) setOpenStep("child");
  }, [childMissing]);
  const focusStep = useRef(false);
  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    document.getElementById(`${titleId}-${openStep}-toggle`)?.focus();
  }, [openStep, titleId]);
  const stepProps = (step: FundStep) => ({
    id: `${titleId}-${step}`,
    step: STEPS.indexOf(step) + 1,
    done: done[step],
    open: openStep === step,
    onOpen: () => setOpenStep(step),
  });
  const continueTo = (next: FundStep) => () => {
    // The button that was pressed closes with its step, so focus follows to the next one.
    focusStep.current = true;
    setOpenStep(done[next] ? (STEPS.find((step) => !done[step]) ?? "entry") : next);
  };

  return (
    <>
      <TaskHeader
        id={titleId}
        title={t("shielded.actionTitles.fund", { symbol })}
        description={t("shielded.descriptions.fund", { symbol })}
      >
        {!props.identityReady ? (
          <div className="pt-3">
            <WarningNotice>{tr("independentKeyRestoredIdentityHint")}</WarningNotice>
          </div>
        ) : null}
      </TaskHeader>

      <div className="mt-6">
        <TaskStep
          {...stepProps("child")}
          title={t("shielded.fields.heirPersonHash", { symbol })}
          summary={heir ? `${heirName} · ${shortHex(heir.personHash)}` : undefined}
          onContinue={continueTo("rule")}
          alternative={
            <TextAction
              disabled={busy}
              onClick={() => props.onParentChoiceChange(otherParent ? "self" : "other")}
            >
              {t(otherParent ? "shielded.fundingParentSelf" : "shielded.fundingParentOther")}
            </TextAction>
          }
        >
          {otherParent ? (
            <FieldBlock
              label={t("shielded.fundingParentPersonHash")}
              htmlFor={parentInputId}
              error={props.otherParentError}
              errorId={parentErrorId}
            >
              <div className="flex gap-2">
                <input
                  id={parentInputId}
                  aria-invalid={!!props.otherParentError}
                  aria-describedby={props.otherParentError ? parentErrorId : undefined}
                  className={`${FIELD_INPUT} min-w-0 flex-1 font-mono`}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={busy}
                  value={props.otherParentInput}
                  onChange={(event) => props.onOtherParentInputChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") props.onOtherParentLookup();
                  }}
                  placeholder="0x…"
                />
                <PanelButton
                  disabled={busy || !props.otherParentInput.trim()}
                  onClick={props.onOtherParentLookup}
                >
                  {t("shielded.fundingParentLookup")}
                </PanelButton>
              </div>
            </FieldBlock>
          ) : null}
          {otherParent && props.otherParentLoaded && props.parentLabel ? (
            <p role="status" className="text-xs text-ink-muted">
              {t("shielded.fields.fundingParent")}:{" "}
              <span className="font-medium text-ink">{props.parentLabel}</span>
            </p>
          ) : null}
          {/* A single version leaves nothing to choose, unless a refresh replaced the chosen one. */}
          {props.parentVersions.length > 0 &&
          (props.parentVersions.length > 1 ||
            !props.parentVersions.includes(Number(props.rootVersion))) ? (
            <div className="max-w-xs">
              <FieldBlock
                label={t("shielded.fields.familyVersion", { symbol })}
                labelId={versionLabelId}
                hint={props.rootVersion ? undefined : t("shielded.fundingVersionRequired", { symbol })}
              >
                <ThemedSelect
                  size="md"
                  labelledBy={versionLabelId}
                  disabled={busy || !wallet}
                  value={props.rootVersion}
                  onChange={props.onRootVersionChange}
                  // A version that is no longer available stays shown but cannot be chosen.
                  placeholder={
                    props.rootVersion && !props.parentVersions.includes(Number(props.rootVersion))
                      ? t("shielded.fundingVersionOption", { symbol, version: props.rootVersion })
                      : t("shielded.fundingVersionPlaceholder", { symbol })
                  }
                  options={props.parentVersions.map((version) => ({
                    value: String(version),
                    label: t("shielded.fundingVersionOption", { symbol, version }),
                  }))}
                />
              </FieldBlock>
            </div>
          ) : null}
          {familyUnavailable ? (
            <p role="alert" className="text-xs text-danger">
              {t(
                wallet.familyRecordsError === "incompatible"
                  ? "shielded.familyRecordsIncompatible"
                  : "shielded.familyRecordsUnavailable",
              )}
            </p>
          ) : null}
          {placeholder ? (
            <p className="rounded-xl bg-surface-alt px-3.5 py-3 text-sm leading-relaxed text-ink-muted">
              {placeholder}
            </p>
          ) : props.heirs.length > 0 ? (
            <fieldset disabled={busy} className="flex min-w-0 flex-col gap-1.5">
              {props.heirs.map((option, index) => {
                const selected = option === heir;
                return (
                  <label
                    key={option.personHash.toLowerCase()}
                    className={`flex min-h-[52px] items-center gap-3 px-3.5 ${choiceCardClass(selected, busy)}`}
                  >
                    <input
                      type="radio"
                      name={`${titleId}-heir`}
                      value={option.personHash}
                      className={CHOICE_INPUT}
                      checked={selected}
                      onChange={() => props.onPersonHashChange(option.personHash)}
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                      {option.label ??
                        t("shielded.recipientPicker.childFallback", { index: index + 1 })}
                    </span>
                    <code className="shrink-0 font-mono text-xs text-ink-muted">
                      {shortHex(option.personHash)}
                    </code>
                  </label>
                );
              })}
            </fieldset>
          ) : null}
          {heir ? (
            <p className="break-all text-xs leading-relaxed text-ink-muted">
              {t("shielded.recipientPicker.identityHash")}:{" "}
              <code className="font-mono text-ink/80">{heir.personHash}</code>
            </p>
          ) : null}
        </TaskStep>

        <TaskStep
          {...stepProps("rule")}
          title={t("shielded.fields.fundingRule", { symbol })}
          summary={props.ruleSummary}
          onContinue={continueTo("entry")}
        >
          {props.policies.length > 0 ? (
            <div className="space-y-2">
              <ThemedSelect
                size="md"
                labelledBy={`${titleId}-rule`}
                value={props.policyHandle}
                disabled={busy}
                onChange={props.onPolicyChange}
                options={[
                  { value: "", label: t("shielded.newFundingRule", { symbol }) },
                  ...props.policies.map((policy, index) => ({
                    value: policy.handle,
                    label: t("shielded.policyOption", {
                      symbol,
                      index: index + 1,
                      identity:
                        props.parentLabel ??
                        t("shielded.fundingVersionOption", {
                          symbol,
                          version: policy.rootVersionIndex,
                        }),
                      amount: formatShieldedAmount(policy.amountPerPeriod, decimals),
                      days: policy.periodDays,
                    }),
                  })),
                ]}
              />
              <p className="text-[13px] leading-relaxed text-ink-muted">
                {t("shielded.fundingRuleHint", { symbol })}
              </p>
            </div>
          ) : null}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(8.25rem,100%),1fr))] items-end gap-x-2 gap-y-3 sm:gap-x-3">
            {selectedPolicy ? (
              <>
                <FieldBlock label={t("shielded.fields.rate", { symbol })}>
                  <p
                    role="status"
                    className="flex h-11 items-center rounded-[10px] bg-surface-alt px-3 text-[15px] tabular-nums text-ink"
                  >
                    {formatShieldedAmount(selectedPolicy.amountPerPeriod, decimals)}
                  </p>
                </FieldBlock>
                <FieldBlock label={t("shielded.fields.periodDays", { symbol })}>
                  <p
                    role="status"
                    className="flex h-11 items-center rounded-[10px] bg-surface-alt px-3 text-sm text-ink"
                  >
                    {t("shielded.periodDaysSummary", { symbol, days: selectedPolicy.periodDays })}
                  </p>
                </FieldBlock>
              </>
            ) : (
              <>
                <FieldBlock label={t("shielded.fields.rate", { symbol })}>
                  <input
                    aria-label={t("shielded.fields.rate", { symbol })}
                    className={FIELD_INPUT}
                    inputMode="decimal"
                    value={props.amount}
                    disabled={busy}
                    onChange={(event) => props.onAmountChange(event.target.value)}
                    placeholder="10"
                  />
                </FieldBlock>
                <FieldBlock
                  label={t("shielded.fields.periodDays", { symbol })}
                  labelId={periodLabelId}
                >
                  <ThemedSelect
                    size="md"
                    labelledBy={periodLabelId}
                    disabled={busy}
                    value={customPeriodDays ? "custom" : props.periodDays}
                    onChange={(choice) => {
                      setCustomPeriodDays(choice === "custom");
                      props.onPeriodDaysChange(choice === "custom" ? "" : choice);
                    }}
                    options={[
                      ...SHIELDED_PERIOD_DAY_PRESETS.map((days) => ({
                        value: String(days),
                        label: t("shielded.periodDaysSummary", { symbol, days }),
                      })),
                      { value: "custom", label: t("shielded.customPeriodDays", { symbol }) },
                    ]}
                  />
                </FieldBlock>
              </>
            )}
            <FieldBlock label={t("shielded.fields.periods", { symbol })}>
              <input
                aria-label={t("shielded.fields.periods", { symbol })}
                className={FIELD_INPUT}
                inputMode="numeric"
                value={props.periods}
                disabled={busy}
                onChange={(event) => props.onPeriodsChange(event.target.value)}
              />
            </FieldBlock>
          </div>
          {!selectedPolicy && customPeriodDays ? (
            <div className="max-w-[12.5rem]">
              <FieldBlock
                label={t("shielded.fields.customPeriodDays", { symbol })}
                error={periodDaysError}
                errorId={periodErrorId}
              >
                <input
                  aria-label={t("shielded.fields.customPeriodDays", { symbol })}
                  aria-invalid={!!periodDaysError}
                  aria-describedby={periodDaysError ? periodErrorId : undefined}
                  className={FIELD_INPUT}
                  inputMode="numeric"
                  disabled={busy}
                  value={props.periodDays}
                  onChange={(event) => props.onPeriodDaysChange(event.target.value)}
                  placeholder="30"
                />
              </FieldBlock>
            </div>
          ) : null}
        </TaskStep>

        <TaskStep
          {...stepProps("entry")}
          title={t("shielded.fundingModeLabel", { symbol })}
          summary={tr(ENTRY_KEYS[props.entry].label)}
        >
          <fieldset className="flex min-w-0 flex-col gap-1.5" disabled={busy || fixed}>
            {ENTRIES.filter((mode) => mode === props.entry || (entriesOpen && !fixed)).map((mode) => {
              const selected = mode === props.entry;
              return (
                <label
                  key={mode}
                  className={`flex flex-col gap-1.5 px-3.5 py-3 ${choiceCardClass(selected, busy || fixed)}`}
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name={`${titleId}-entry`}
                      aria-label={tr(ENTRY_KEYS[mode].label)}
                      className={CHOICE_INPUT}
                      checked={selected}
                      onChange={() => props.onEntryChange(mode)}
                    />
                    <span className="flex-1 text-sm font-semibold text-ink">
                      {tr(ENTRY_KEYS[mode].label)}
                    </span>
                    {mode === "privateIndependent" && !fixed ? (
                      <span className={BADGE_ACCENT}>{tr("recommended")}</span>
                    ) : null}
                  </span>
                  {selected ? (
                    <span className="pl-7 text-[13px] leading-relaxed text-ink-muted">
                      {tr(ENTRY_KEYS[mode].hint)}
                    </span>
                  ) : null}
                </label>
              );
            })}
          </fieldset>
          {fixed ? (
            <p className="text-xs text-ink-muted">{tr("fundingEntryFixed")}</p>
          ) : entriesOpen ? null : (
            <TextAction
              className="self-start"
              disabled={busy}
              aria-expanded={false}
              onClick={() => setEntriesOpen(true)}
            >
              {t("shielded.fundingOtherModes")}
            </TextAction>
          )}
          {props.entry === "privateIndependent" ? (
            <ShieldedReceiveCodeInput
              purpose="fund"
              code={props.code}
              hint={t("shielded.privateLetters.fundPrivacy")}
              error={codeError}
              onChange={props.onCodeChange}
              verification={verification}
              disabled={busy}
            />
          ) : props.entry === "privateConvenient" ? (
            <ShieldedRecipientInput
              purpose="fund"
              recipientSuiteId={heir?.identitySuiteId}
              method={props.recipientInputMethod}
              onMethodChange={props.onRecipientInputMethodChange}
              code={props.code}
              codeHint={t("shielded.privateLetters.fundPrivacy")}
              codeError={codeError}
              onCodeChange={props.onCodeChange}
              credentialsFormRef={props.recipientFormRef}
              findRecipientIdentities={props.findRecipientIdentities}
              onGenerateCode={props.onGenerateRecipientCode}
              busy={busy}
              verification={verification}
            />
          ) : null}
          {props.templateHandle ? (
            <details className="text-xs text-ink-muted">
              <summary className="cursor-pointer">{tr("originalTemplate")}</summary>
              <p className="mt-2 break-all font-mono">{props.templateHandle}</p>
            </details>
          ) : null}
        </TaskStep>
      </div>
    </>
  );
}
