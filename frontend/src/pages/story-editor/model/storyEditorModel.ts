import { ethers } from "ethers";
import { getTransactionErrorContext } from "@deepfamily/chain-client";
import { encodePublicStoryRecord } from "../../../shared/config/storyEncoding";
import { getFriendlyErrorMessage } from "../../../shared/lib/errors";
import type { NodeData, StoryRecord, StoryMetadata } from "../../../shared/model";
import { formatHashMiddle } from "../../../shared/model";

export interface PrefetchedStoryState {
  prefetchedStory?: {
    tokenId: string;
    nickname?: string;
    fullName?: string;
    storyMetadata?: StoryMetadata;
    storyRecords?: StoryRecord[];
  };
}

export interface RecordFormData {
  title: string;
  content: string;
  expectedPayloadHash?: string;
  recordType: number;
  attachmentURI: string;
}

export const STORY_SEGMENT_BYTES = 16_384;
export const STORY_WARNING_ORANGE_BYTES = STORY_SEGMENT_BYTES - 200;
export const STORY_WARNING_YELLOW_BYTES = STORY_SEGMENT_BYTES - 400;
export const STORY_MAX_ATTACHMENT_BYTES = 256;

export const initialRecordFormData: RecordFormData = {
  title: "",
  content: "",
  recordType: 1,
  attachmentURI: "",
  expectedPayloadHash: undefined,
};

export function convertRecordTypeToNumber(type: number | string | null | undefined): number {
  if (type === null || type === undefined || type === "") return 0;
  if (typeof type === "number" && Number.isFinite(type)) return type;
  if (typeof type === "string") {
    const trimmed = type.trim();
    if (!trimmed) return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Number(type as any);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeStoryRecords(
  records: StoryRecord[] | undefined,
): StoryRecord[] | undefined {
  return records?.map((record) => ({
    ...record,
    recordType: convertRecordTypeToNumber(record.recordType),
    attachmentURI: record.attachmentURI ?? "",
  }));
}

export function computeStoryPayloadHash(
  content: string,
  recordType = 1,
  attachmentURI = "",
  title = "",
): string {
  return ethers.keccak256(encodePublicStoryRecord({ title, content, recordType, attachmentURI }));
}

export function formatStoryHash(hash?: string): string {
  return formatHashMiddle(hash);
}

export function getByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function resolveAttachmentUrl(uri: string): string {
  if (!uri) return "";
  if (uri.startsWith("ipfs://")) {
    return `https://ipfs.io/ipfs/${uri.slice(7)}`;
  }
  return uri;
}

export function getByteWarningColor(byteLen: number): string {
  if (byteLen > STORY_SEGMENT_BYTES) return "text-orange-600 dark:text-orange-400 font-medium";
  if (byteLen > STORY_WARNING_ORANGE_BYTES) {
    return "text-orange-600 dark:text-orange-400 font-medium";
  }
  if (byteLen > STORY_WARNING_YELLOW_BYTES) return "text-yellow-600 dark:text-yellow-500";
  return "text-gray-500 dark:text-gray-400";
}

export function isRecordFormDirty(formData: RecordFormData): boolean {
  const trimmed = (formData.content || "").trim();
  return (
    formData.title.length > 0 ||
    trimmed.length > 0 ||
    (formData.attachmentURI || "").length > 0 ||
    formData.recordType !== 1
  );
}

export function sortStoryRecords(records: StoryRecord[] | undefined): StoryRecord[] {
  return [...(records || [])].sort((a, b) => a.recordIndex - b.recordIndex);
}

export function buildNodeDetailsFromNft(data: any, tokenId: string | undefined): NodeData {
  const core = data.core;
  return {
    id: `${data.personHash}:${data.versionIndex}`,
    personHash: data.personHash,
    versionIndex: data.versionIndex,
    fullName: core?.fullName,
    nickname: core?.nickname,
    disclosureMask: core?.disclosureMask,
    isBirthBC: core?.isBirthBC,
    isDeathBC: core?.isDeathBC,
    gender: core?.gender,
    birthYear: core?.birthYear,
    birthMonth: core?.birthMonth,
    birthDay: core?.birthDay,
    birthPlace: core?.birthPlace,
    deathYear: core?.deathYear,
    deathMonth: core?.deathMonth,
    deathDay: core?.deathDay,
    deathPlace: core?.deathPlace,
    tokenId,
  } as NodeData;
}

export function getValidTokenId(tokenId: string | undefined): string | undefined {
  return tokenId && /^\d+$/.test(tokenId) ? tokenId : undefined;
}

/**
 * Whether a failed append is only this page being behind the chain.
 *
 * Both tellings carry the same reason: the client-side guard in
 * addStoryRecordService raises it before signing, and the archive reverts with
 * it when a record slipped in between the estimate and the send.
 */
export function isStaleStoryError(error: any): boolean {
  const reason = error?.reason;
  return reason === "StoryIndexMismatch" || reason === "StoryHeadMismatch";
}

function confirmedStoryError(
  error: unknown,
  t: (key: string, fallback: string) => string,
): string | undefined {
  const context = getTransactionErrorContext(error);
  if (!context.transactionConfirmed) return undefined;
  const message = context.verificationFailure === "read"
    ? t(
        "storyRecordEditor.confirmedReadFailed",
        "The transaction is confirmed. Refresh the page to load its details.",
      )
    : t(
        "storyRecordEditor.confirmedVerificationMismatch",
        "The transaction is confirmed, but the retrieved data did not pass verification. Check the transaction details.",
      );
  return [
    message,
    context.transactionHash
      ? `${t("transaction.rowTransaction", "Transaction")}: ${context.transactionHash}` : "",
  ].filter(Boolean).join("\n");
}

export function mapStorySubmitError(
  error: unknown,
  t: (key: string, fallback: string) => string,
): string {
  return confirmedStoryError(error, t) ?? getFriendlyErrorMessage(
    error,
    t as any,
    t("storyRecordEditor.operationFailed", "Operation failed"),
    { preferDetailsForUnknown: true },
  );
}

export function mapStorySealError(
  error: unknown,
  t: (key: string, fallback: string) => string,
): string {
  return confirmedStoryError(error, t) ?? getFriendlyErrorMessage(
    error,
    t as any,
    t("storyRecordEditor.sealFailed", "Seal failed"),
    {
      preferDetailsForUnknown: true,
    },
  );
}

/**
 * Tone of the composer's byte meter. The editor used to surface the byte budget
 * as one coloured line of text; the meter needs the same thresholds as a value
 * it can style a track with.
 */
export type ByteMeterTone = "normal" | "warn" | "over";

export function getByteMeterTone(byteLen: number): ByteMeterTone {
  if (byteLen > STORY_SEGMENT_BYTES) return "over";
  if (byteLen > STORY_WARNING_YELLOW_BYTES) return "warn";
  return "normal";
}

/** Fill fraction (0–1) of the byte meter track. */
export function getByteMeterRatio(byteLen: number): number {
  if (STORY_SEGMENT_BYTES <= 0) return 0;
  return Math.max(0, Math.min(1, byteLen / STORY_SEGMENT_BYTES));
}
