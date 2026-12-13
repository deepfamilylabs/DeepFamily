/**
 * PersonHashCalculator
 *
 * UI component for computing an identity hash (keccak256(identityCommitment))
 * used by DeepFamily ZK flows. When a passphrase is present, the identity secret
 * is derived locally via Argon2id in a worker before computing the final hash.
 * Security note: callers should prefer `onPublicFormChange`/imperative ref APIs
 * to avoid lifting the passphrase into parent state.
 */
import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  forwardRef,
  useImperativeHandle,
  useId,
} from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_IDENTITY_SUITE_ID,
  SUPPORTED_IDENTITY_SUITE_IDS,
  isValidPartialDate,
} from "@deepfamily/protocol-core";
import { ChevronDown, Eye, EyeOff, Info } from "lucide-react";
import {
  CopyIconButton,
  MODAL_FIELD_SM,
  ModalShell,
  OVERLAY_Z_INDEX,
  useListboxA11y,
  useToast,
} from "../../../shared/ui";
import {
  validatePassphraseStrength,
  normalizePassphraseForHash,
  classifyProtocolPassphraseRisk,
  type ProtocolPassphraseRisk,
} from "../../../shared/crypto/passphraseStrength";
import { safeCanonicalizeFullName } from "../../../shared/identity/fullName";
import { cryptoWorkerCall, type PersonIdentityLookupContext, type PersonIdentityCandidate } from "../../../shared/workers/cryptoWorkerClient";
import { PersonIdentitySuiteSelect, type PersonIdentityRole } from "./PersonIdentitySuiteSelect";

const MAX_FULL_NAME_BYTES = 256;

const getByteLength = (str: string): number => {
  return new TextEncoder().encode(str).length;
};

// Field error component
const FieldError: React.FC<{ message?: string }> = ({ message }) => (
  <div className={`text-xs h-4 leading-4 ${message ? "text-danger" : "text-transparent"}`}>
    {message || "placeholder"}
  </div>
);

// Simple themed select component
const ThemedSelect: React.FC<{
  value: number;
  onChange: (v: number) => void;
  options: { value: number; label: string }[];
  className?: string;
}> = ({ value, onChange, options, className = "" }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();
  const selectedIndex = options.findIndex((option) => option.value === value);
  const {
    activeIndex,
    activeOptionId,
    getOptionId,
    handleButtonKeyDown,
    selectOption,
    setActiveIndex,
  } = useListboxA11y({
    open,
    options,
    selectedIndex,
    listboxId,
    getOptionKey: (option) => option.value,
    onOpen: () => setOpen(true),
    onClose: () => setOpen(false),
    onSelect: (option) => {
      onChange(option.value);
      setOpen(false);
    },
    buttonRef,
    focusButtonOnSelect: true,
  });

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const current = options.find((o) => o.value === value)?.label ?? "";
  const handleRootBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const nextFocusedElement = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (!event.currentTarget.contains(nextFocusedElement)) {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} onBlur={handleRootBlur} className={`relative ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={handleButtonKeyDown}
        className="w-full h-10 px-3 rounded-lg border border-hairline-strong bg-surface text-left text-xs text-ink focus:outline-hidden focus:ring-3 focus:ring-primary/15 hover:bg-surface-alt/60 transition flex items-center justify-between"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
      >
        <span className="truncate">{current}</span>
        <ChevronDown size={16} className="text-ink-muted" />
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-full rounded-lg border border-hairline bg-surface shadow-lg overflow-hidden">
          <ul id={listboxId} role="listbox" className="max-h-60 overflow-auto">
            {options.map((o, index) => (
              <li
                key={o.value}
                id={getOptionId(o, index)}
                role="option"
                aria-selected={o.value === value}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  selectOption(index);
                }}
                className={`px-3 py-2 text-xs cursor-pointer select-none transition-colors ${
                  o.value === value
                    ? "bg-primary/10 text-orange-700 dark:text-orange-300"
                    : index === activeIndex
                      ? "bg-surface-muted text-ink"
                      : "text-ink hover:bg-surface-muted"
                }`}
              >
                {o.label}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

// Hash form schema and types
const optionalPassphrase = z
  .union([z.string(), z.undefined(), z.null()])
  .transform((val) => (typeof val === "string" ? val : ""));

const hashFormSchema = z.object({
  fullName: z
    .string()
    .min(1)
    .refine((val) => safeCanonicalizeFullName(val).length > 0, "Name required")
    .refine(
      (val) => getByteLength(safeCanonicalizeFullName(val)) <= MAX_FULL_NAME_BYTES,
      "Name exceeds max bytes",
    ),
  isBirthBC: z.boolean(),
  birthYear: z
    .union([z.number().int().min(0).max(10000), z.literal("")])
    .transform((val) => (val === "" ? 0 : val)),
  birthMonth: z
    .union([z.number().int().min(0).max(12), z.literal("")])
    .transform((val) => (val === "" ? 0 : val)),
  birthDay: z
    .union([z.number().int().min(0).max(31), z.literal("")])
    .transform((val) => (val === "" ? 0 : val)),
  gender: z.number().int().min(0).max(3),
  passphrase: optionalPassphrase,
});

export type HashForm = z.infer<typeof hashFormSchema>;

export type PublicHashForm = Omit<HashForm, "passphrase"> & { hasPassphrase: boolean; identitySuiteId?: number; resolvedPersonHash?: string };
export type SecretHashInputs = { passphrase: string; confirmPassphrase?: string };

type HashFormInput = {
  fullName: string;
  isBirthBC: boolean;
  birthYear?: number | "";
  birthMonth?: number | "";
  birthDay?: number | "";
  gender: number;
};

// Component props interface
interface PersonHashCalculatorProps {
  className?: string;
  onPublicFormChange?: (formData: PublicHashForm) => void;
  /** Fires with the computed identity hash ("" while empty/computing). */
  onComputedHashChange?: (hash: string) => void;
  onPassphraseChange?: (risk: ProtocolPassphraseRisk) => void;
  /** Fires on confirmation edits only; the confirmation never changes the hash. */
  onPassphraseConfirmationChange?: () => void;
  showTitle?: boolean;
  collapsible?: boolean;
  isOpen?: boolean;
  onToggle?: () => void;
  initialValues?: {
    identitySuiteId?: number;
    fullName?: string;
    gender?: number;
    birthYear?: number;
    birthMonth?: number;
    birthDay?: number;
    isBirthBC?: boolean;
  };
  identitySuiteId?: number;
  /** The enclosing action resolves the suite instead of asking the user. */
  autoResolveSuite?: boolean;
  identityRole?: PersonIdentityRole;
  identityLookupContext?: PersonIdentityLookupContext;
  onIdentityChoiceChange?: () => void;
  requirePassphraseConfirmation?: boolean;
  /** Disable live hash computation when the enclosing action derives the identity itself. */
  computeHash?: boolean;
  /** Allow the complete protocol date range for asset credentials; text preparation is shared. */
  independentKeyCredentials?: boolean;
  /** Hide explanatory passphrase help and strength details in focused action forms. */
  showPassphraseGuidance?: boolean;
}

export type PersonHashCalculatorHandle = {
  getPublicFormData: () => PublicHashForm;
  /** Original field values, before an identity suite canonicalizes the name. */
  getRawIdentityFields: () => Omit<HashForm, "passphrase">;
  getSecretInputs: () => SecretHashInputs;
  hasPassphrase: () => boolean;
  passphrasesMatch: () => boolean;
  clearSecretInputs: () => void;
};

export const PersonHashCalculator = forwardRef<
  PersonHashCalculatorHandle,
  PersonHashCalculatorProps
>(
  (
    {
      className = "",
      onPublicFormChange,
      onComputedHashChange,
      onPassphraseChange,
      onPassphraseConfirmationChange,
      showTitle = true,
      collapsible = false,
      isOpen = true,
      onToggle,
      initialValues,
      identitySuiteId: fixedSuiteId,
      autoResolveSuite = false,
      identityRole,
      identityLookupContext,
      onIdentityChoiceChange,
      requirePassphraseConfirmation = false,
      computeHash = true,
      independentKeyCredentials = false,
      showPassphraseGuidance = true,
    },
    ref,
  ) => {
    const { t, i18n } = useTranslation();
    const [selectedSuite, setSelectedSuite] = useState(
      identityRole ? DEFAULT_IDENTITY_SUITE_ID : initialValues?.identitySuiteId ?? DEFAULT_IDENTITY_SUITE_ID,
    );
    const requestedSuite = fixedSuiteId ?? selectedSuite;
    const [internalOpen, setInternalOpen] = useState(true);
    const [showPassphrase, setShowPassphrase] = useState(false);
    const [showConfirmPassphrase, setShowConfirmPassphrase] = useState(false);
    const [showPassphraseHelp, setShowPassphraseHelp] = useState(false);
    const [passphraseRevision, setPassphraseRevision] = useState(0);
    const [namePasteError, setNamePasteError] = useState(false);
    const [passphrasePasteError, setPassphrasePasteError] = useState(false);
    const [confirmationPasteError, setConfirmationPasteError] = useState(false);
    const toast = useToast();
    const passphraseInputRef = useRef<HTMLInputElement | null>(null);
    const confirmPassphraseInputRef = useRef<HTMLInputElement | null>(null);
    const hashJobRef = useRef<AbortController | null>(null);
    const skipClearedLookup = useRef(false);
    const pageHiddenRef = useRef(false);
    const passphraseHelpTitleId = useId();
    const passphraseHelpDescriptionId = useId();
    const passphraseInputId = useId();
    const passphraseErrorId = useId();
    const namePasteErrorId = useId();
    const confirmationPasteErrorId = useId();
    const multilinePasteMessage = t(
      "search.hashCalculator.multilinePasteRejected",
      "This single-line field cannot preserve line breaks. The paste was cancelled and the previous value was kept.",
    );
    const handleSingleLinePaste = (
      event: React.ClipboardEvent<HTMLInputElement>,
      setError: (error: boolean) => void,
    ) => {
      // Cancel before the browser silently removes CR/LF. Keep only an error
      // flag in React state; clipboard text and passphrases stay out of state.
      const containsLineBreak = /[\r\n]/u.test(event.clipboardData.getData("text/plain"));
      if (containsLineBreak) event.preventDefault();
      setError(containsLineBreak);
    };

    // Use external state if provided, otherwise use internal state
    const currentOpen = collapsible ? (onToggle ? isOpen : internalOpen) : true;
    const handleToggle = () => {
      if (onToggle) {
        onToggle();
      } else {
        setInternalOpen(!internalOpen);
      }
    };

    // Create schema with translations
    const hashFormSchema = useMemo(
      () =>
        z
          .object({
            fullName: z
              .string()
              .min(1, t("search.validation.required"))
              .refine((val) => safeCanonicalizeFullName(val).length > 0, {
                message: t("search.validation.required"),
              })
              .refine(
                (val) => getByteLength(safeCanonicalizeFullName(val)) <= MAX_FULL_NAME_BYTES,
                {
                  message: t("search.validation.nameTooLong"),
                },
              ),
            isBirthBC: z.boolean(),
            birthYear: z
              .union([
                z
                  .number()
                  .int()
                  .min(0, t("search.validation.yearRange"))
                  .max(independentKeyCredentials ? 65535 : 9999, t("search.validation.yearRange")),
                z.literal(""),
              ])
              .optional()
              .transform((val) => (val === "" || val === undefined ? 0 : val)),
            birthMonth: z
              .union([
                z
                  .number()
                  .int()
                  .min(0, t("search.validation.monthRange"))
                  .max(12, t("search.validation.monthRange")),
                z.literal(""),
              ])
              .optional()
              .transform((val) => (val === "" || val === undefined ? 0 : val)),
            birthDay: z
              .union([
                z
                  .number()
                  .int()
                  .min(0, t("search.validation.dayRange"))
                  .max(31, t("search.validation.dayRange")),
                z.literal(""),
              ])
              .optional()
              .transform((val) => (val === "" || val === undefined ? 0 : val)),
            gender: z.number().int().min(0).max(3),
          })
          .refine(
            (data) => {
              // If AD (Anno Domini), the year must not exceed the current year
              if (
                !independentKeyCredentials &&
                !data.isBirthBC &&
                data.birthYear > new Date().getFullYear()
              ) {
                return false;
              }
              return true;
            },
            {
              message: t("search.validation.yearExceedsCurrent"),
              path: ["birthYear"],
            },
          ),
      [t, independentKeyCredentials],
    );

    const {
      register,
      formState: { errors },
      setValue,
      watch,
      getValues,
    } = useForm<HashFormInput>({
      resolver: zodResolver(hashFormSchema),
      defaultValues: {
        fullName: initialValues?.fullName || "",
        isBirthBC: initialValues?.isBirthBC || false,
        birthYear: initialValues?.birthYear || "",
        birthMonth: initialValues?.birthMonth || "",
        birthDay: initialValues?.birthDay || "",
        gender: initialValues?.gender || 0,
      },
    });

    // Watch for form changes and notify parent
    const fullName = watch("fullName");
    const isBirthBC = watch("isBirthBC");
    const birthYear = watch("birthYear");
    const birthMonth = watch("birthMonth");
    const birthDay = watch("birthDay");
    const gender = watch("gender");

    // Cache only display metadata. Neither hook values nor dependency arrays
    // may retain a raw or normalized copy of the identity passphrase.
    const {
      risk: passphraseRisk,
      hasPassphrase,
      strength: passwordStrength,
    } = (() => {
      const rawPassphrase = passphraseInputRef.current?.value ?? "";
      const normalized = normalizePassphraseForHash(rawPassphrase);
      return {
        risk: classifyProtocolPassphraseRisk(rawPassphrase),
        hasPassphrase: normalized.length > 0,
        strength: validatePassphraseStrength(normalized, false),
      };
    })();
    const isPassphraseDisallowed = passphraseRisk === "disallowed";

    const buildTransformedData = useCallback((
      values?: Partial<HashFormInput>,
    ): Omit<HashForm, "passphrase"> => {
      const snapshot = values ?? getValues();
      return {
        fullName: safeCanonicalizeFullName(snapshot.fullName || ""),
        isBirthBC: snapshot.isBirthBC || false,
        birthYear:
          snapshot.birthYear === "" || snapshot.birthYear === undefined
            ? 0
            : Number(snapshot.birthYear),
        birthMonth:
          snapshot.birthMonth === "" || snapshot.birthMonth === undefined
            ? 0
            : Number(snapshot.birthMonth),
        birthDay:
          snapshot.birthDay === "" || snapshot.birthDay === undefined
            ? 0
            : Number(snapshot.birthDay),
        gender: Number(snapshot.gender || 0),
      };
    }, [getValues]);

    // Discovery derives all suites together. Changing the selected role's suite
    // can reuse those candidates, even if the user makes a choice during lookup.
    const localSuite = identityLookupContext ? undefined : requestedSuite;
    const hashInput = useMemo(() => ({
      identity: buildTransformedData({ fullName, isBirthBC, birthYear, birthMonth, birthDay, gender: Number(gender || 0) }),
      identityLookupContext, localSuite, passphraseRevision,
    }), [fullName, isBirthBC, birthYear, birthMonth, birthDay, gender, buildTransformedData, identityLookupContext, localSuite, passphraseRevision]);
    // This form also starts lookups without a submit event. Check dates before scheduling a job.
    const { identity } = hashInput;
    const validBirthDate = independentKeyCredentials || isValidPartialDate(
      identity.birthYear, identity.birthMonth, identity.birthDay, identity.isBirthBC,
    );
    const [discovery, setDiscovery] = useState<{
      input: typeof hashInput;
      candidates: PersonIdentityCandidate[];
      failed?: boolean;
    }>();
    // A result belongs only to the exact fields, passphrase revision and deployment used to find it.
    const result = discovery?.input === hashInput ? discovery : undefined;
    const choice = result?.candidates.find(candidate => candidate.identitySuiteId === requestedSuite);
    const identitySuiteId = identityLookupContext ? choice?.identitySuiteId : requestedSuite;
    const resolvedPersonHash = choice?.personHash;
    const [localHash, setComputedHash] = useState("");
    const computedHash = identityLookupContext ? resolvedPersonHash ?? "" : localHash;
    const [isComputingHash, setIsComputingHash] = useState(false);

    const passphrasesMatch = useCallback(() => {
      if (!requirePassphraseConfirmation) return true;
      const first = passphraseInputRef.current?.value ?? "";
      const second = confirmPassphraseInputRef.current?.value ?? "";
      if (classifyProtocolPassphraseRisk(first) === "disallowed" || classifyProtocolPassphraseRisk(second) === "disallowed")
        return first === second;
      return normalizePassphraseForHash(first) === normalizePassphraseForHash(second);
    }, [requirePassphraseConfirmation]);

    const clearSecretInputs = useCallback(() => {
      hashJobRef.current?.abort();
      skipClearedLookup.current = true;
      if (passphraseInputRef.current) passphraseInputRef.current.value = "";
      if (confirmPassphraseInputRef.current) confirmPassphraseInputRef.current.value = "";
      setShowPassphrase(false);
      setShowConfirmPassphrase(false);
      setPassphrasePasteError(false);
      setConfirmationPasteError(false);
      setComputedHash("");
      setIsComputingHash(false);
      setPassphraseRevision((revision) => revision + 1);
    }, []);

    useLayoutEffect(() => {
      // Keep the elements for cleanup: React detaches their refs on unmount.
      const passphraseInput = passphraseInputRef.current;
      const confirmPassphraseInput = confirmPassphraseInputRef.current;
      const hidePassphrases = () => {
        setShowPassphrase(false);
        setShowConfirmPassphrase(false);
      };
      const pageHide = () => {
        pageHiddenRef.current = true;
        clearSecretInputs();
      };
      const pageShow = () => {
        pageHiddenRef.current = false;
      };
      const visibilityChanged = () => {
        if (document.visibilityState === "hidden") hidePassphrases();
      };
      window.addEventListener("pagehide", pageHide);
      window.addEventListener("pageshow", pageShow);
      window.addEventListener("blur", hidePassphrases);
      document.addEventListener("visibilitychange", visibilityChanged);
      return () => {
        window.removeEventListener("pagehide", pageHide);
        window.removeEventListener("pageshow", pageShow);
        window.removeEventListener("blur", hidePassphrases);
        document.removeEventListener("visibilitychange", visibilityChanged);
        hashJobRef.current?.abort();
        if (passphraseInput) passphraseInput.value = "";
        if (confirmPassphraseInput) confirmPassphraseInput.value = "";
      };
    }, [clearSecretInputs]);

    const onComputedHashChangeRef = useRef(onComputedHashChange);
    useEffect(() => {
      onComputedHashChangeRef.current = onComputedHashChange;
    }, [onComputedHashChange]);
    useEffect(() => {
      onComputedHashChangeRef.current?.(computedHash);
    }, [computedHash]);

    const onPublicFormChangeRef = useRef(onPublicFormChange);

    useEffect(() => {
      onPublicFormChangeRef.current = onPublicFormChange;
    }, [onPublicFormChange]);

    useImperativeHandle(
      ref,
      () => ({
        getRawIdentityFields: () => {
          const values = getValues();
          return {
            fullName: values.fullName,
            isBirthBC: values.isBirthBC,
            birthYear:
              values.birthYear === "" || values.birthYear === undefined
                ? 0
                : Number(values.birthYear),
            birthMonth:
              values.birthMonth === "" || values.birthMonth === undefined
                ? 0
                : Number(values.birthMonth),
            birthDay:
              values.birthDay === "" || values.birthDay === undefined ? 0 : Number(values.birthDay),
            gender: Number(values.gender),
          };
        },
        getPublicFormData: () => {
          return {
            ...buildTransformedData(),
            identitySuiteId,
            ...(resolvedPersonHash ? { resolvedPersonHash } : {}),
            hasPassphrase:
              normalizePassphraseForHash(passphraseInputRef.current?.value ?? "").length > 0,
          };
        },
        getSecretInputs: () => ({
          passphrase: passphraseInputRef.current?.value ?? "",
          ...(requirePassphraseConfirmation
            ? { confirmPassphrase: confirmPassphraseInputRef.current?.value ?? "" }
            : {}),
        }),
        hasPassphrase: () =>
          normalizePassphraseForHash(passphraseInputRef.current?.value ?? "").length > 0,
        passphrasesMatch,
        clearSecretInputs,
      }),
      [
        getValues,
        buildTransformedData,
        identitySuiteId,
        resolvedPersonHash,
        passphrasesMatch,
        requirePassphraseConfirmation,
        clearSecretInputs,
      ],
    );

    useEffect(() => {
      onPublicFormChangeRef.current?.({
        ...hashInput.identity,
        identitySuiteId,
        ...(resolvedPersonHash ? { resolvedPersonHash } : {}),
        hasPassphrase,
      });
    }, [hashInput, hasPassphrase, identitySuiteId, resolvedPersonHash]);

    useEffect(() => {
      // Any edited field invalidates the previously computed hash immediately.
      setComputedHash("");
      const justCleared = skipClearedLookup.current;
      skipClearedLookup.current = false;
      if (!computeHash || !validBirthDate || pageHiddenRef.current || !hashInput.identity.fullName || isPassphraseDisallowed ||
        (identityLookupContext && (justCleared || !passphrasesMatch()))) {
        setIsComputingHash(false);
        return;
      }

      let cancelled = false;
      const controller = new AbortController();
      hashJobRef.current = controller;
      const timer = window.setTimeout(
        () => {
          setIsComputingHash(true);
          const passphrase = passphraseInputRef.current?.value ?? "";
          const options = { timeoutMs: identityLookupContext ? 240_000 : 180_000, signal: controller.signal };
          const job = identityLookupContext
            ? cryptoWorkerCall("findPersonIdentities", { identity: hashInput.identity, rawPassphrase: passphrase, context: identityLookupContext }, options)
                .then(candidates => {
                  if (cancelled || controller.signal.aborted) return;
                  setDiscovery({ input: hashInput, candidates });
                })
            : cryptoWorkerCall("computeIdentityHash", {
                input: { ...hashInput.identity, passphrase, identitySuiteId: hashInput.localSuite },
              }, options).then(({ identityHash }) => {
                if (!cancelled && !controller.signal.aborted) setComputedHash(identityHash);
              });
          job
            .catch(() => {
              if (!cancelled && !controller.signal.aborted) {
                setComputedHash("");
                if (identityLookupContext) setDiscovery({ input: hashInput, candidates: [], failed: true });
              }
            })
            .finally(() => {
              if (hashJobRef.current === controller) hashJobRef.current = null;
              if (!cancelled && !controller.signal.aborted) {
                setIsComputingHash(false);
              }
            });
        },
        hasPassphrase || identityLookupContext ? 250 : 0,
      );

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
        controller.abort();
        if (hashJobRef.current === controller) hashJobRef.current = null;
      };
    }, [
      hashInput, identityLookupContext, isPassphraseDisallowed, computeHash, validBirthDate, hasPassphrase, passphrasesMatch,
    ]);

    const content = (
      <div className="space-y-2">
        {!identityRole && !autoResolveSuite && !identityLookupContext && fixedSuiteId === undefined && SUPPORTED_IDENTITY_SUITE_IDS.length > 1 && (
          <label className="block space-y-1 text-xs text-ink-muted">
            <span>{t("search.hashCalculator.identitySuite")}</span>
            <select className="block rounded-lg border border-hairline bg-surface px-3 py-2 text-ink"
              value={identitySuiteId} onChange={event => setSelectedSuite(Number(event.target.value))}>
              {SUPPORTED_IDENTITY_SUITE_IDS.map(suite => (
                <option key={suite} value={suite}>{t("shielded.identitySuiteOption", { suite })}</option>
              ))}
            </select>
          </label>
        )}
        <div className="w-full space-y-1">
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted mb-1">
                {t("search.hashCalculator.name")} <span className="text-danger">*</span>
              </label>
              <input
                className={MODAL_FIELD_SM}
                placeholder={t("search.hashCalculator.nameInputPlaceholder")}
                {...register("fullName", { onChange: () => setNamePasteError(false) })}
                onPaste={(event) => handleSingleLinePaste(event, setNamePasteError)}
                aria-invalid={namePasteError || undefined}
                aria-describedby={namePasteError ? namePasteErrorId : undefined}
              />
              {namePasteError ? (
                <p id={namePasteErrorId} role="alert" className="mt-1 text-xs text-danger">
                  {multilinePasteMessage}
                </p>
              ) : (
                <FieldError message={errors.fullName?.message} />
              )}
            </div>

            <div className="w-28 sm:w-28 shrink-0">
              <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted mb-1">
                {t("search.hashCalculator.gender")}
              </label>
              <ThemedSelect
                value={Number(gender ?? 0)}
                onChange={(v) => setValue("gender", v, { shouldValidate: true, shouldDirty: true })}
                options={[
                  { value: 0, label: t("search.hashCalculator.genderOptions.unknown") },
                  { value: 1, label: t("search.hashCalculator.genderOptions.male") },
                  { value: 2, label: t("search.hashCalculator.genderOptions.female") },
                  { value: 3, label: t("search.hashCalculator.genderOptions.other") },
                ]}
              />
              <FieldError message={errors.gender?.message} />
            </div>
          </div>

          <div className="flex flex-nowrap items-start gap-1">
            <div className="flex items-start gap-1">
              <div className="w-20">
                <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted mb-1">
                  {t("search.hashCalculator.isBirthBC")}
                </label>
                <ThemedSelect
                  value={isBirthBC ? 1 : 0}
                  onChange={(v) =>
                    setValue("isBirthBC", v === 1, { shouldValidate: true, shouldDirty: true })
                  }
                  options={[
                    { value: 0, label: t("search.hashCalculator.bcOptions.ad") },
                    { value: 1, label: t("search.hashCalculator.bcOptions.bc") },
                  ]}
                />
                <FieldError />
              </div>

              <div className="w-20 sm:w-[120px]">
                <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted mb-1">
                  {t("search.hashCalculator.birthYearLabel")}
                </label>
                <input
                  type="number"
                  min="0"
                  max={
                    independentKeyCredentials ? 65535 : isBirthBC ? 9999 : new Date().getFullYear()
                  }
                  placeholder={
                    independentKeyCredentials
                      ? "0–65535"
                      : isBirthBC
                        ? "<10000"
                        : "<=" + new Date().getFullYear()
                  }
                  className={MODAL_FIELD_SM}
                  {...register("birthYear", {
                    setValueAs: (v) =>
                      v === "" ? "" : Number(v),
                  })}
                />
                <FieldError message={errors.birthYear?.message} />
              </div>
            </div>

            <div className="w-24">
              <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted mb-1">
                {t("search.hashCalculator.birthMonthLabel")}
              </label>
              <input
                type="number"
                min="0"
                max="12"
                placeholder={t("search.hashCalculator.birthMonth")}
                className={MODAL_FIELD_SM}
                {...register("birthMonth", {
                  setValueAs: (v) =>
                    v === "" ? "" : Number(v),
                })}
              />
              <FieldError message={errors.birthMonth?.message} />
            </div>

            <div className="w-24">
              <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted mb-1">
                {t("search.hashCalculator.birthDayLabel")}
              </label>
              <input
                type="number"
                min="0"
                max="31"
                placeholder={t("search.hashCalculator.birthDay")}
                aria-invalid={!validBirthDate || undefined}
                className={MODAL_FIELD_SM}
                {...register("birthDay", {
                  setValueAs: (v) =>
                    v === "" ? "" : Number(v),
                })}
              />
              <FieldError
                message={validBirthDate
                  ? errors.birthDay?.message
                  : t("search.validation.invalidBirthDate", "Check the birth date.")}
              />
            </div>
          </div>
          <div className="w-full mt-2">
            <div className="flex items-center gap-2 mb-1">
              <label
                htmlFor={passphraseInputId}
                className="flex flex-wrap items-center gap-1 text-[11px] font-semibold uppercase tracking-normal sm:tracking-wide text-ink-muted whitespace-normal sm:whitespace-nowrap leading-tight"
              >
                {t("search.hashCalculator.passphrase", "Identity passphrase")}
              </label>
              {showPassphraseGuidance ? (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowPassphraseHelp(!showPassphraseHelp)}
                    className="text-ink-subtle hover:text-primary transition-colors"
                    aria-label={t(
                      "search.hashCalculator.passphraseHelp.buttonAriaLabel",
                      "Identity passphrase help",
                    )}
                  >
                    <Info size={14} />
                  </button>
                  <ModalShell
                    isOpen={showPassphraseHelp}
                    onClose={() => setShowPassphraseHelp(false)}
                    ariaLabelledBy={passphraseHelpTitleId}
                    ariaDescribedBy={passphraseHelpDescriptionId}
                    closeLabel={t("common.close", "Close")}
                    bare
                    zIndex={OVERLAY_Z_INDEX.nestedModal}
                  >
                    <div
                      className={`fixed ${OVERLAY_Z_INDEX.nestedModal} top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 max-w-[90vw] p-4 bg-surface border border-gray-200 dark:border-gray-600 rounded-lg shadow-xl`}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <div id={passphraseHelpTitleId} className="font-semibold text-ink">
                            {t(
                              "search.hashCalculator.passphraseHelp.title",
                              "Passphrase Information",
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowPassphraseHelp(false)}
                            className="w-6 h-6 flex items-center justify-center text-ink-subtle hover:text-gray-600 dark:hover:text-gray-300 hover:bg-surface-muted rounded-sm"
                            aria-label={t("common.close", "Close")}
                          >
                            ×
                          </button>
                        </div>

                        <div id={passphraseHelpDescriptionId} className="space-y-3 text-sm">
                          <div className="text-ink-muted">
                            <div className="mb-1 font-medium text-blue-600 dark:text-blue-400">
                              {t(
                                "search.hashCalculator.passphraseHelp.privacy",
                                "Privacy Protection",
                              )}
                            </div>
                            <div className="text-xs leading-relaxed">
                              {t(
                                "search.hashCalculator.passphraseHelp.privacyDesc",
                                "Adds an extra protection layer to your identity hash, preventing others from guessing your identity through name and birth date.",
                              )}
                            </div>
                          </div>

                          <div className="text-ink-muted">
                            <div className="mb-1 font-medium text-green-600 dark:text-green-400">
                              {t(
                                "search.hashCalculator.passphraseHelp.optional",
                                "Completely Optional",
                              )}
                            </div>
                            <div className="text-xs leading-relaxed">
                              {t(
                                "search.hashCalculator.passphraseHelp.optionalDesc",
                                "Optional for genealogy records. For an identity that will receive funds, choose a strong passphrase and keep it private.",
                              )}
                            </div>
                          </div>

                          <div className="text-ink-muted">
                            <div className="mb-1 font-medium text-primary">
                              {t(
                                "search.hashCalculator.passphraseHelp.remember",
                                "Please Remember",
                              )}
                            </div>
                            <div className="text-xs leading-relaxed">
                              {t(
                                "search.hashCalculator.passphraseHelp.rememberDesc",
                                "Keep your identity passphrase safe. It cannot be recovered, and you need the same passphrase to unlock this record again.",
                              )}
                            </div>
                          </div>

                          <div className="text-ink-muted">
                            <div className="mb-1 font-medium text-indigo-600 dark:text-indigo-400">
                              {t(
                                "search.hashCalculator.passphraseHelp.privacyNoteTitle",
                                "Local Only",
                              )}
                            </div>
                            <div className="text-xs leading-relaxed text-ink-muted dark:text-gray-300">
                              {t(
                                "search.hashCalculator.passphraseHelp.privacyNote",
                                "Your passphrase stays on this device. The fields, nickname, portrait and biography you choose to publish on an NFT are public on-chain.",
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </ModalShell>
                </div>
              ) : null}
              {identityRole && DEFAULT_IDENTITY_SUITE_ID > 1 && (
                <PersonIdentitySuiteSelect
                  role={identityRole}
                  suite={requestedSuite}
                  candidates={result?.candidates}
                  onChange={suite => {
                    if (suite === requestedSuite) return;
                    setSelectedSuite(suite);
                    onIdentityChoiceChange?.();
                  }}
                />
              )}
            </div>
            <div className="relative">
              <input
                id={passphraseInputId}
                type={showPassphrase ? "text" : "password"}
                className={`${MODAL_FIELD_SM} pr-10`}
                placeholder={
                  showPassphraseGuidance
                    ? t(
                        "search.hashCalculator.passphrasePlaceholder",
                        "Enter a personal passphrase, preferably 15 or more characters",
                      )
                    : t("search.hashCalculator.passphrase", "Identity passphrase")
                }
                inputMode="text"
                autoCapitalize="none"
                autoComplete="new-password"
                autoCorrect="off"
                spellCheck={false}
                lang={i18n.language}
                ref={passphraseInputRef}
                aria-invalid={isPassphraseDisallowed || passphrasePasteError || undefined}
                aria-describedby={
                  isPassphraseDisallowed || passphrasePasteError ? passphraseErrorId : undefined
                }
                onPaste={(event) => handleSingleLinePaste(event, setPassphrasePasteError)}
                onChange={() => {
                  setPassphrasePasteError(false);
                  setComputedHash("");
                  setIsComputingHash(false);
                  setPassphraseRevision((r) => r + 1);
                  onPassphraseChange?.(
                    classifyProtocolPassphraseRisk(passphraseInputRef.current?.value ?? ""),
                  );
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassphrase(!showPassphrase)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle hover:text-gray-600 dark:hover:text-gray-300 transition-colors focus:outline-hidden"
                aria-label={
                  showPassphrase
                    ? t(
                        "search.hashCalculator.passphraseVisibility.hide",
                        "Hide identity passphrase",
                      )
                    : t(
                        "search.hashCalculator.passphraseVisibility.show",
                        "Show identity passphrase",
                      )
                }
              >
                {showPassphrase ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {(isPassphraseDisallowed || passphrasePasteError) && (
              <p id={passphraseErrorId} role="alert" className="mt-1 text-xs text-danger">
                {passphrasePasteError
                  ? multilinePasteMessage
                  : t(
                      "search.hashCalculator.passphraseDisallowed",
                      "This passphrase is invalid for these credentials. Re-enter the affected text.",
                    )}
              </p>
            )}

            {showPassphraseGuidance && (
              <p className="mt-1 text-[11px] text-ink-muted">
                {t(
                  "search.hashCalculator.identityInputRule",
                  "Names and identity passphrases use single-line fields. Only leading and trailing whitespace is removed; internal spaces and other entered characters are preserved exactly.",
                )}
              </p>
            )}

            {requirePassphraseConfirmation ? (
              <>
                <div className="relative mt-2">
                  <input
                    type={showConfirmPassphrase ? "text" : "password"}
                    className={`${MODAL_FIELD_SM} pr-10`}
                    placeholder={t(
                      "search.hashCalculator.confirmPassphrasePlaceholder",
                      "Repeat the identity passphrase (empty is allowed)",
                    )}
                    inputMode="text"
                    autoCapitalize="none"
                    autoComplete="new-password"
                    autoCorrect="off"
                    spellCheck={false}
                    lang={i18n.language}
                    ref={confirmPassphraseInputRef}
                    aria-invalid={confirmationPasteError || undefined}
                    aria-describedby={confirmationPasteError ? confirmationPasteErrorId : undefined}
                    onPaste={(event) => handleSingleLinePaste(event, setConfirmationPasteError)}
                    onChange={() => {
                      setConfirmationPasteError(false);
                      if (identityLookupContext) setPassphraseRevision(value => value + 1);
                      onPassphraseConfirmationChange?.();
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassphrase((value) => !value)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle hover:text-gray-600 dark:hover:text-gray-300 transition-colors focus:outline-hidden"
                    aria-label={
                      showConfirmPassphrase
                        ? t("search.hashCalculator.passphraseVisibility.hide", "Hide passphrase")
                        : t("search.hashCalculator.passphraseVisibility.show", "Show passphrase")
                    }
                  >
                    {showConfirmPassphrase ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {confirmationPasteError && (
                  <p
                    id={confirmationPasteErrorId}
                    role="alert"
                    className="mt-1 text-xs text-danger"
                  >
                    {multilinePasteMessage}
                  </p>
                )}
              </>
            ) : null}

            {/* Password strength indicator */}
            {showPassphraseGuidance && hasPassphrase && (
              <div className="mt-1 space-y-1">
                <div className="flex items-center gap-2">
                  <div className="flex gap-1 flex-1">
                    {/* 5-level indicator bars */}
                    <div
                      className={`h-1 flex-1 rounded ${
                        passwordStrength.level === "weak"
                          ? "bg-red-400"
                          : passwordStrength.entropy >= 50
                            ? "bg-red-400"
                            : "bg-gray-200 dark:bg-gray-600"
                      }`}
                    />
                    <div
                      className={`h-1 flex-1 rounded ${
                        passwordStrength.level === "medium"
                          ? "bg-orange-400"
                          : passwordStrength.entropy >= 80
                            ? "bg-orange-400"
                            : "bg-gray-200 dark:bg-gray-600"
                      }`}
                    />
                    <div
                      className={`h-1 flex-1 rounded ${
                        passwordStrength.level === "strong"
                          ? "bg-yellow-400"
                          : passwordStrength.entropy >= 128
                            ? "bg-yellow-400"
                            : "bg-gray-200 dark:bg-gray-600"
                      }`}
                    />
                    <div
                      className={`h-1 flex-1 rounded ${
                        passwordStrength.level === "very-strong"
                          ? "bg-green-400"
                          : passwordStrength.entropy >= 192
                            ? "bg-green-400"
                            : "bg-gray-200 dark:bg-gray-600"
                      }`}
                    />
                    <div
                      className={`h-1 flex-1 rounded ${
                        passwordStrength.level === "excellent"
                          ? "bg-blue-500"
                          : "bg-gray-200 dark:bg-gray-600"
                      }`}
                    />
                  </div>
                  <span
                    className={`text-xs font-medium whitespace-nowrap ${
                      passwordStrength.level === "weak"
                        ? "text-danger"
                        : passwordStrength.level === "medium"
                          ? "text-primary"
                          : passwordStrength.level === "strong"
                            ? "text-yellow-600 dark:text-yellow-400"
                            : passwordStrength.level === "very-strong"
                              ? "text-green-600 dark:text-green-400"
                              : "text-blue-600 dark:text-blue-400"
                    }`}
                  >
                    {passwordStrength.level === "weak"
                      ? t("search.hashCalculator.passwordStrength.weak", "Weak")
                      : passwordStrength.level === "medium"
                        ? t("search.hashCalculator.passwordStrength.medium", "Medium")
                        : passwordStrength.level === "strong"
                          ? t("search.hashCalculator.passwordStrength.strong", "Strong")
                          : passwordStrength.level === "very-strong"
                            ? t("search.hashCalculator.passwordStrength.veryStrong", "Very Strong")
                            : t("search.hashCalculator.passwordStrength.excellent", "Excellent")}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
        {(result?.failed || choice?.history === "unavailable") && (
          <div role="alert" className="space-y-1 text-sm text-danger">
            <p>{t(result?.failed ? "addVersion.identityLookupFailed" : "addVersion.historyUnavailable")}</p>
            <button type="button" className="underline" onClick={() => setPassphraseRevision(value => value + 1)}>{t("common.retry")}</button>
          </div>
        )}
        {computeHash && (computedHash || isComputingHash) && (
          <div className="space-y-2">
            {/* Local calculation result */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-1 sm:overflow-hidden">
              <span className="shrink-0 text-xs text-ink-muted">
                {t("search.hashCalculator.calculatedHash")}:
              </span>
              {isComputingHash ? (
                <span className="font-mono text-xs text-ink-muted">
                  {identityLookupContext ? t("addVersion.findingIdentity") : t("search.hashCalculator.calculatingHash", "Computing identity hash...")}
                </span>
              ) : (
                <>
                  <HashInline
                    value={computedHash}
                    className="font-mono text-sm leading-none text-ink-muted tracking-tight"
                    wrapOnMobile
                  />
                  <CopyIconButton
                    onClick={async () => {
                      try {
                        if (
                          navigator.clipboard &&
                          typeof navigator.clipboard.writeText === "function"
                        ) {
                          await navigator.clipboard.writeText(computedHash);
                          toast.success(t("search.copied"));
                          return;
                        }
                      } catch {}
                      try {
                        const ta = document.createElement("textarea");
                        ta.value = computedHash;
                        ta.style.position = "fixed";
                        ta.style.left = "-9999px";
                        document.body.appendChild(ta);
                        ta.focus();
                        ta.select();
                        const ok = document.execCommand("copy");
                        document.body.removeChild(ta);
                        if (ok) {
                          toast.success(t("search.copied"));
                        } else {
                          toast.error(t("search.copyFailed"));
                        }
                      } catch {
                        toast.error(t("search.copyFailed"));
                      }
                    }}
                    label={t("search.copy")}
                    size="sm"
                  />
                </>
              )}
            </div>
          </div>
        )}
      </div>
    );

    if (!collapsible) {
      // If className contains borderless styles, return content directly
      if (className.includes("border-0") || className.includes("shadow-none")) {
        return <div className={className}>{content}</div>;
      }

      return (
        <div
          className={`rounded-lg border border-hairline/70 bg-surface shadow-xs overflow-hidden ${className}`}
        >
          {showTitle && (
            <div className="bg-orange-50 dark:bg-gray-800/60 px-4 py-2 border-b border-hairline/60">
              <h3 className="text-sm font-semibold text-ink">{t("search.hashCalculator.title")}</h3>
            </div>
          )}
          <div className="py-6 px-3">{content}</div>
        </div>
      );
    }

    return (
      <div
        className={`rounded-lg border border-hairline/70 bg-surface shadow-xs overflow-hidden ${className}`}
      >
        <div
          className="bg-orange-50 dark:bg-gray-800/60 px-4 py-2 flex items-center justify-between cursor-pointer border-b border-hairline/60"
          onClick={handleToggle}
        >
          {showTitle && (
            <h3 className="text-sm font-semibold text-ink">{t("search.hashCalculator.title")}</h3>
          )}
          <button
            type="button"
            className="text-sm px-2 py-1 rounded-sm border bg-surface border-hairline-strong text-ink-muted hover:bg-surface-alt transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              handleToggle();
            }}
            aria-expanded={currentOpen}
          >
            {currentOpen ? "-" : "+"}
          </button>
        </div>
        {currentOpen && <div className="py-4 px-3">{content}</div>}
      </div>
    );
  },
);

export default PersonHashCalculator;

// Inline hash renderer: shows full when fits; otherwise 10...8 middle ellipsis
/**
 * Hashes and addresses render in full inside dialogs — no measure-and-truncate.
 * `wrapOnMobile` is kept so call sites can opt into wrapping at narrow widths;
 * everywhere else the value breaks across lines rather than being abbreviated.
 */
const HashInline: React.FC<{
  value: string;
  className?: string;
  titleText?: string;
  wrapOnMobile?: boolean;
}> = ({ value, className = "", titleText, wrapOnMobile = false }) => (
  <span
    className={`min-w-0 break-all ${wrapOnMobile ? "w-full sm:w-auto" : ""} ${className}`}
    title={titleText ?? value}
  >
    {value}
  </span>
);
