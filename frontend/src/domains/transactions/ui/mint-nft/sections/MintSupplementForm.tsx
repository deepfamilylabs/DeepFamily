import { useId } from "react";
import type { FieldErrors, UseFormRegister, UseFormSetValue, UseFormWatch } from "react-hook-form";
import {
  MODAL_FIELD,
  MODAL_LABEL,
  MODAL_TEXTAREA,
  ModalSectionHeading,
  getFieldErrorA11y,
} from "../../../../../shared/ui";
import { SUPPLEMENT_FIELDS, bitFor } from "../model/mintProfile";
import type { MintNFTFormValues, MintNFTT } from "../model/mintNftTypes";
import { fieldLabels } from "./MintDisclosureSection";

export interface MintSupplementFormProps {
  t: MintNFTT;
  register: UseFormRegister<MintNFTFormValues>;
  errors: FieldErrors<MintNFTFormValues>;
  setValue: UseFormSetValue<MintNFTFormValues>;
  watch: UseFormWatch<MintNFTFormValues>;
}

export function MintSupplementForm({
  t,
  register,
  errors,
  setValue,
  watch,
}: MintSupplementFormProps) {
  const id = useId();
  const mask = watch("disclosureMask");
  const labels = fieldLabels(t);
  const storyA11y = getFieldErrorA11y({
    invalid: Boolean(errors.story),
    errorId: "mint-nft-story-error",
    describedByIds: [id + "story-hint"],
  });
  return (
    <section className="space-y-3">
      <ModalSectionHeading>
        {t("mintNFT.supplementalInfo", "Contributor details")}
      </ModalSectionHeading>
      <p className="text-xs text-ink-muted">
        {t(
          "mintNFT.unverified",
          "These details are supplied by the minter. They are not verified against the identity record.",
        )}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {SUPPLEMENT_FIELDS.map((field) => {
          const bit = bitFor(field);
          const enabled = !!(mask & bit);
          const isText = field === "birthPlace" || field === "deathPlace";
          const error = errors[field];
          const a11y = getFieldErrorA11y({ invalid: !!error, errorId: id + field });
          return (
            <div key={field} className="space-y-1">
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  className="rounded text-primary border-hairline-strong"
                  checked={enabled}
                  onChange={() => setValue("disclosureMask", mask ^ bit)}
                />
                {labels[field]}
              </label>
              {enabled && (
                <>
                  <input
                    type={isText ? "text" : "number"}
                    aria-label={labels[field]}
                    placeholder={
                      field === "birthPlace"
                        ? t("mintNFT.birthPlacePlaceholder", "e.g. Shaoxing, Zhejiang")
                        : field === "deathPlace"
                          ? t("mintNFT.deathPlacePlaceholder", "e.g. Beijing")
                          : "0"
                    }
                    {...register(
                      field,
                      isText ? {} : { setValueAs: (value) => (value === "" ? "" : Number(value)) },
                    )}
                    {...a11y.fieldProps}
                    className={MODAL_FIELD}
                  />
                  {field === "deathYear" && (
                    <label className="flex items-center gap-2 text-xs text-ink-muted">
                      <input
                        type="checkbox"
                        className="rounded text-primary"
                        {...register("isDeathBC")}
                      />
                      {t("search.hashCalculator.bcOptions.bc", "BC")}
                    </label>
                  )}
                  {error && (
                    <p {...a11y.errorProps} className="text-xs text-danger">
                      {String(error.message)}
                    </p>
                  )}
                </>
              )}
            </div>
          );
        })}
        <label className="flex items-center self-start gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="rounded text-primary border-hairline-strong"
            {...register("publishStory")}
          />
          {t("mintNFT.publishStory", "Publish a biography")}
        </label>
      </div>
      {watch("publishStory") && (
        <div>
          <label htmlFor={id + "story"} className={MODAL_LABEL}>
            {t("mintNFT.story", "Public biography")}
          </label>
          <textarea
            id={id + "story"}
            {...register("story")}
            rows={4}
            {...storyA11y.fieldProps}
            className={MODAL_TEXTAREA}
            placeholder={t("mintNFT.storyPlaceholder", "Enter a brief life story summary...")}
          />
          <p id={id + "story-hint"} className="mt-1 text-xs text-ink-muted">
            {t(
              "mintNFT.descriptionHint",
              "The full biography is public. Wallets can show its opening as the NFT description. Check for details you want to keep private.",
            )}
          </p>
          {errors.story && (
            <p {...storyA11y.errorProps} className="mt-1 text-xs text-danger">
              {String(errors.story.message)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
