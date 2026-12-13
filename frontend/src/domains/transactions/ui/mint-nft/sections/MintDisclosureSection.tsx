import { Check } from "lucide-react";
import { genderText } from "../../../../../shared/model/graph";
import { ModalSectionHeading } from "../../../../../shared/ui";
import { IDENTITY_FIELDS, bitFor, type MintField } from "../model/mintProfile";
import type { MintNFTT, MintPersonInfo } from "../model/mintNftTypes";

export function fieldLabels(t: MintNFTT): Record<MintField, string> {
  return {
    fullName: t("search.hashCalculator.name", "Full name"),
    gender: t("search.hashCalculator.gender", "Gender"),
    birthYear: t("search.hashCalculator.birthYearLabel", "Birth year"),
    birthMonth: t("mintNFT.birthMonth", "Birth month"),
    birthDay: t("mintNFT.birthDay", "Birth day"),
    birthPlace: t("mintNFT.birthPlace", "Birth place"),
    deathYear: t("mintNFT.deathYear", "Death year"),
    deathMonth: t("mintNFT.deathMonth", "Death month"),
    deathDay: t("mintNFT.deathDay", "Death day"),
    deathPlace: t("mintNFT.deathPlace", "Death place"),
  };
}

export function identityText(t: MintNFTT, person: MintPersonInfo) {
  const unknown = t("search.hashCalculator.genderOptions.unknown", "Unknown");
  return {
    fullName: person.fullName,
    gender: genderText(person.gender, (key, fallback) => t(key, fallback ?? "")) || unknown,
    birthYear: person.birthYear
      ? `${person.birthYear}${person.isBirthBC ? " " + t("search.hashCalculator.bcOptions.bc", "BC") : ""}`
      : unknown,
    birthMonth: person.birthMonth || unknown,
    birthDay: person.birthDay || unknown,
  };
}

export function MintDisclosureSection({
  t,
  identity,
  mask,
  allFilledMask,
  history,
  setMask,
  onLock,
}: {
  t: MintNFTT;
  identity: MintPersonInfo;
  mask: number;
  allFilledMask: number;
  history: number;
  setMask: (value: number) => void;
  onLock: () => void;
}) {
  const labels = fieldLabels(t);
  const text = identityText(t, identity);
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1 text-sm font-semibold text-success">
          <Check size={16} aria-hidden />
          {t("mintNFT.unlocked", "Identity matches the selected record")}
        </span>
        <button
          type="button"
          onClick={onLock}
          className="shrink-0 text-sm font-semibold text-primary underline"
        >
          {t("mintNFT.relock", "Lock")}
        </button>
      </div>
      <ModalSectionHeading>
        {t("mintNFT.selectFields", "What to publish on this NFT")}
      </ModalSectionHeading>
      <p className="text-xs text-ink-muted">
        {t(
          "mintNFT.historyHint",
          "Only checked identity and contributor fields will be published. Nickname, portrait and biography are separate choices. Other NFTs for this person can be linked, and earlier disclosures cannot be withdrawn.",
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {[
          [0, t("mintNFT.hideAll", "Hide all fields")],
          [history, t("mintNFT.selectPrevious", "Previously disclosed only")],
          [allFilledMask, t("mintNFT.selectAll", "Publish all filled fields")],
        ].map(([value, label]) => (
          <button
            key={label}
            type="button"
            onClick={() => setMask(Number(value))}
            className="text-xs font-semibold text-ink py-2 px-3 rounded-lg bg-surface-alt hover:bg-surface-muted"
          >
            {label}
          </button>
        ))}
      </div>
      <div className="overflow-hidden rounded-xl border border-hairline divide-y divide-hairline">
        {IDENTITY_FIELDS.map((field) => {
          const bit = bitFor(field);
          return (
            <label key={field} className="flex items-center gap-3 px-3 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={!!(mask & bit)}
                aria-label={labels[field]}
                onChange={() => setMask(mask ^ bit)}
                className="rounded border-hairline-strong text-primary"
              />
              <span className="flex-1 min-w-0 text-xs text-ink-muted">
                {labels[field]}
                <bdi className="block text-sm text-ink font-medium whitespace-pre-wrap wrap-anywhere">
                  {text[field]}
                </bdi>
              </span>
              <span className="text-xs text-ink-muted">
                {history & bit
                  ? t("mintNFT.wasPublic", "Already public")
                  : (mask & bit) !== 0
                    ? t("mintNFT.newPublic", "New disclosure")
                    : t("mintNFT.notPublic", "Not disclosed")}
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
