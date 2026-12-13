import { DEFAULT_IDENTITY_SUITE_ID } from "@deepfamily/protocol-core";
import type { Ref } from "react";
import { PersonHashCalculator, type PersonHashCalculatorHandle } from "../../../../person";
import type { MintNFTT, MintPersonInfo } from "../model/mintNftTypes";
import type { ProtocolPassphraseRisk } from "../../../../../shared/crypto/passphraseStrength";
import { ModalSectionHeading } from "../../../../../shared/ui";

export interface MintPersonProofSectionProps {
  t: MintNFTT;
  personCalcRef: Ref<PersonHashCalculatorHandle>;
  personInfo: MintPersonInfo | null;
  hasTargetHash: boolean;
  targetSelfSuiteId: number | null;
  onComputedHashChange: (value: string) => void;
  onPersonInfoChange: (value: MintPersonInfo) => void;
  onPassphraseChange: (risk: ProtocolPassphraseRisk) => void;
}

export function MintPersonProofSection({
  t,
  personCalcRef,
  personInfo,
  hasTargetHash,
  targetSelfSuiteId,
  onComputedHashChange,
  onPersonInfoChange,
  onPassphraseChange,
}: MintPersonProofSectionProps) {
  return (
    <>
      <div className="space-y-4">
        <ModalSectionHeading>{t("mintNFT.basicInfo", "Basic Information")}</ModalSectionHeading>
        <p className="text-xs text-ink-muted leading-relaxed">
          {DEFAULT_IDENTITY_SUITE_ID > 1 && targetSelfSuiteId !== null
            ? t("mintNFT.targetProtocolHint", { suite: targetSelfSuiteId })
            : t(
                "mintNFT.basicInfoMustMatch",
                "Enter the original identity details and passphrase to unlock this record locally. Only selected fields will be made public.",
              )}
        </p>

        <PersonHashCalculator
          ref={personCalcRef}
          showTitle={false}
          collapsible={false}
          className="bg-transparent border-0 shadow-none p-0!"
          identityRole={hasTargetHash ? undefined : "person"}
          identitySuiteId={targetSelfSuiteId ?? undefined}
          autoResolveSuite={hasTargetHash}
          computeHash={!hasTargetHash || targetSelfSuiteId !== null}
          requirePassphraseConfirmation
          onPassphraseChange={onPassphraseChange}
          onComputedHashChange={onComputedHashChange}
          onPassphraseConfirmationChange={() => onPassphraseChange("empty")}
          initialValues={
            personInfo
              ? {
                  fullName: personInfo.fullName,
                  gender: personInfo.gender,
                  birthYear: personInfo.birthYear,
                  birthMonth: personInfo.birthMonth,
                  birthDay: personInfo.birthDay,
                  isBirthBC: personInfo.isBirthBC,
                }
              : undefined
          }
          onPublicFormChange={(formData) => {
            onPersonInfoChange({
              fullName: formData.fullName,
              gender: formData.gender,
              birthYear: formData.birthYear,
              birthMonth: formData.birthMonth,
              birthDay: formData.birthDay,
              isBirthBC: formData.isBirthBC,
            });
          }}
        />
      </div>
    </>
  );
}
