import { ConsentSection } from "../../shared/ConsentSection";
import type { AddVersionConsents, AddVersionT } from "../model/addVersionTypes";

interface AddVersionConsentSectionProps {
  t: AddVersionT;
  consents: AddVersionConsents;
  consentError: string | null;
  onToggleConsent: (key: keyof AddVersionConsents) => void;
}

export function AddVersionConsentSection({
  t,
  consents,
  consentError,
  onToggleConsent,
}: AddVersionConsentSectionProps) {
  const items: Array<{ key: keyof AddVersionConsents; label: string }> = [
    {
      key: "hash",
      label: t(
        "addVersion.consentHash",
        "I understand the person and parent hashes, selected version numbers, and submitter address are recorded publicly and permanently.",
      ),
    },
    {
      key: "legal",
      label: t(
        "addVersion.consentLegal",
        "I confirm the relationship is accurate and I am authorized to publish it.",
      ),
    },
    {
      key: "passphrase",
      label: t(
        "addVersion.consentPassphrase",
        "I understand that someone who knows or guesses the identity details can try passphrases offline and compare the resulting hash. Leaving the passphrase empty makes that check easier.",
      ),
    },
  ];

  return (
    <ConsentSection
      title={t("addVersion.consentTitle", "Informed consent (required)")}
      items={items}
      consents={consents}
      error={consentError}
      onToggle={onToggleConsent}
    />
  );
}
