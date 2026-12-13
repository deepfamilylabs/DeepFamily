import { encodeBase64 } from "ethers";
import { Image } from "lucide-react";
import { ModalSectionHeading } from "../../../../../shared/ui";
import {
  bitFor,
  IDENTITY_FIELDS,
  SUPPLEMENT_FIELDS,
  type MintPublication,
} from "../model/mintProfile";
import type { MintNFTT } from "../model/mintNftTypes";
import { fieldLabels, identityText } from "./MintDisclosureSection";

export function MintNFTPreview({
  t,
  publication,
  history,
}: {
  t: MintNFTT;
  publication: MintPublication;
  history: number;
}) {
  const { profile, avatar, storyTitle, story } = publication;
  const { identity, supplement, nickname, disclosureMask } = profile;
  const name = nickname || identity.fullName;
  const labels = fieldLabels(t);
  const values = identityText(t, identity);
  const disclosed = IDENTITY_FIELDS.filter((field) => disclosureMask & bitFor(field));
  const newlyPublic = disclosed.filter((field) => !(history & bitFor(field)));
  const wasPublic = IDENTITY_FIELDS.filter((field) => history & bitFor(field));
  const extras = SUPPLEMENT_FIELDS.filter((field) => disclosureMask & bitFor(field));
  const contributed = [
    ...extras.map((field) => labels[field]),
    nickname && t("mintNFT.nicknameLabel", "Nickname"),
    avatar !== "0x" && t("mintNFT.avatarPublic", "Public portrait"),
    story && t("mintNFT.story", "Public biography"),
  ].filter(Boolean);
  const none = t("mintNFT.none", "None");
  const unknown = t("search.hashCalculator.genderOptions.unknown", "Unknown");

  return (
    <section className="space-y-3 text-sm text-ink">
      <ModalSectionHeading>{t("mintNFT.preview", "Public NFT preview")}</ModalSectionHeading>
      <div className="space-y-3 p-4 rounded-xl bg-surface border border-hairline wrap-anywhere">
        <div className="flex items-center gap-3">
          {avatar !== "0x" ? (
            <img
              alt={t("mintNFT.avatarPublic", "Public portrait")}
              src={"data:image/jpeg;base64," + encodeBase64(avatar)}
              className="w-16 h-16 rounded-lg"
            />
          ) : (
            <span
              aria-hidden
              className="inline-flex items-center justify-center w-16 h-16 shrink-0 rounded-full bg-surface-muted text-ink-muted"
            >
              <Image size={24} />
            </span>
          )}
          <div>
            <bdi className="block font-semibold text-lg whitespace-pre-wrap">
              {name || "DeepFamily #…"}
            </bdi>
            {nickname && (
              <p className="text-xs text-ink-muted">
                {t("mintNFT.nicknameSelf", "Nickname chosen by minter")}
              </p>
            )}
            {avatar === "0x" && (
              <p className="text-xs text-ink-muted">
                {t("mintNFT.generated", "Final artwork is generated from the assigned NFT number.")}
              </p>
            )}
          </div>
        </div>
        <div>
          <p className="font-medium text-success">
            {t("mintNFT.verifiedFields", "Matched to the identity commitment")}
          </p>
          {disclosed.length ? (
            disclosed.map((field) => (
              <div key={field}>
                {labels[field]}　<bdi className="whitespace-pre-wrap">{values[field]}</bdi>
              </div>
            ))
          ) : (
            <p>{t("mintNFT.noIdentity", "Proof only. No identity fields shown.")}</p>
          )}
        </div>
        {extras.length > 0 && (
          <div>
            <p className="font-medium">{t("mintNFT.supplementalInfo", "Contributor details")}</p>
            {extras.map((field) => (
              <div key={field}>
                {labels[field]}　
                <bdi className="whitespace-pre-wrap">
                  {supplement[field] || unknown}
                  {field === "deathYear" &&
                    !!supplement.deathYear &&
                    supplement.isDeathBC &&
                    " " + t("search.hashCalculator.bcOptions.bc", "BC")}
                </bdi>
              </div>
            ))}
          </div>
        )}
        {story && (
          <div>
            <p className="font-medium">{storyTitle || t("mintNFT.story", "Public biography")}</p>
            <p className="max-h-40 overflow-auto whitespace-pre-wrap">{story}</p>
          </div>
        )}
      </div>
      <div className="space-y-1 text-xs text-ink-muted">
        <p>
          {t("mintNFT.previousIdentity", "Previously disclosed identity fields")}　
          {wasPublic.map((field) => labels[field]).join(" / ") || none}
        </p>
        <p className={newlyPublic.length ? "font-semibold text-warning" : ""}>
          {t("mintNFT.newIdentity", "Newly disclosed identity fields")}　
          {newlyPublic.map((field) => labels[field]).join(" / ") || none}
        </p>
        <p className={contributed.length ? "font-semibold text-warning" : ""}>
          {t("mintNFT.publicContributions", "Self-reported information published now")}　
          {contributed.join(" / ") || none}
        </p>
      </div>
    </section>
  );
}
