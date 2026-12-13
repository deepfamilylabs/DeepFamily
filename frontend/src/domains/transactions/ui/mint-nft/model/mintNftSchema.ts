import { z } from "zod";
import { isValidPartialDate, trimUnicodeWhiteSpace } from "@deepfamily/protocol-core";
import { ALL_MASK, bitFor } from "./mintProfile";
import type { MintNFTT } from "./mintNftTypes";

const byteLength = (s: string) => new TextEncoder().encode(s).length;
const numberOrEmpty = z.union([z.number(), z.literal("")]);

export const createMintNFTSchema = (t: MintNFTT) =>
  z
    .object({
      nickname: z.string().refine(
        (value) => {
          try {
            return byteLength(trimUnicodeWhiteSpace(value)) <= 128;
          } catch {
            return false;
          }
        },
        t("mintNFT.validation.nickname", "Use at most 128 UTF-8 bytes for the nickname."),
      ),
      disclosureMask: z.number().int().min(0).max(ALL_MASK),
      avatar: z.string(),
      avatarAccepted: z.boolean(),
      birthPlace: z.string(),
      isDeathBC: z.boolean(),
      deathYear: numberOrEmpty,
      deathMonth: numberOrEmpty,
      deathDay: numberOrEmpty,
      deathPlace: z.string(),
      publishStory: z.boolean(),
      storyTitle: z.string(),
      story: z.string(),
    })
    .superRefine((data, ctx) => {
      const issue = (field: keyof typeof data, message: string) =>
        ctx.addIssue({ code: "custom", path: [field], message });
      if (data.avatar !== "0x" && !data.avatarAccepted)
        issue(
          "avatarAccepted",
          t("mintNFT.acceptAvatar", "Confirm publication or remove the portrait."),
        );
      if (data.publishStory && data.story === "" && data.storyTitle.trim())
        issue(
          "story",
          t(
            "mintNFT.validation.storyRequiredForTitle",
            "Add biography content before setting a title",
          ),
        );
      for (const field of ["birthPlace", "deathPlace"] as const) {
        if (data.disclosureMask & bitFor(field) && byteLength(data[field]) > 256)
          issue(field, t(`mintNFT.validation.${field}TooLong`, "Use at most 256 UTF-8 bytes."));
      }
      const visible = (field: "deathYear" | "deathMonth" | "deathDay") =>
        data.disclosureMask & bitFor(field) ? Number(data[field]) : 0;
      const maximum = {
        deathYear: data.isDeathBC ? 9999 : new Date().getUTCFullYear(),
        deathMonth: 12,
        deathDay: 31,
      };
      for (const field of ["deathYear", "deathMonth", "deathDay"] as const) {
        const value = Number(data[field]);
        if (
          data.disclosureMask & bitFor(field) &&
          (!Number.isInteger(value) || value < 0 || value > maximum[field])
        )
          return issue(field, t("mintNFT.validation.invalidDate", "Check the date."));
      }
      if (
        !isValidPartialDate(
          visible("deathYear"),
          visible("deathMonth"),
          visible("deathDay"),
          data.isDeathBC,
        )
      )
        issue("deathDay", t("mintNFT.validation.invalidDate", "Check the date."));
    });

export type MintNFTSchema = ReturnType<typeof createMintNFTSchema>;
