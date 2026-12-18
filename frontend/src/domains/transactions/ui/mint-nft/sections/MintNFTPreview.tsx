import { biographyDescription } from "@deepfamily/protocol-core";
import { encodeBase64 } from "ethers";
import { nftDisplayName } from "../../../../../shared/model/graph";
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
  const name = nftDisplayName({ disclosureMask, fullName: identity.fullName, nickname }, "…");
  const description = biographyDescription(story);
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
          {avatar !== "0x" && (
            <img
              alt={t("mintNFT.avatarPublic", "Public portrait")}
              src={"data:image/jpeg;base64," + encodeBase64(avatar)}
              className="w-16 h-16 rounded-lg"
            />
          )}
          <div>
            <bdi className="block font-semibold text-lg whitespace-pre-wrap">
              {name}
            </bdi>
            {nickname && (
              <p className="text-xs text-ink-muted">
                {disclosureMask & bitFor("fullName") ? (
                  <>{t("mintNFT.nicknameLabel", "Nickname")}　<bdi className="whitespace-pre-wrap">{nickname}</bdi></>
                ) : t("mintNFT.nicknameSelf", "Nickname chosen by minter")}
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
        {description && (
          <div className="space-y-1">
            <p className="font-medium">{t("mintNFT.description", "NFT description")}</p>
            <p dir="auto" className="max-h-40 overflow-auto whitespace-pre-wrap">{description}</p>
            {storyTitle && <p className="font-medium whitespace-pre-wrap">{storyTitle}</p>}
            {description !== story && (
              <details>
                <summary className="cursor-pointer text-primary">
                  {t("mintNFT.fullBiography", "Full public biography")}
                </summary>
                <p dir="auto" className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">{story}</p>
              </details>
            )}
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
