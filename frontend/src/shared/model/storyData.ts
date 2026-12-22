import { ethers } from "ethers";
import { computeStoryRecordsHead } from "./story";
import { getStoryPresentation } from "./storyPresentation";
import type { StoryRecord, StoryMetadata } from "./graph";

export interface StoryIntegrity {
  missing: number[];
  lengthMatch: boolean;
  hashMatch: boolean | null;
  computedLength: number;
  computedHash?: string;
}

export interface StorySnapshot {
  records: StoryRecord[];
  fullStory: string;
  integrity: StoryIntegrity;
}

export interface StoryDataResult {
  records: StoryRecord[];
  fullStory: string;
  integrity: StoryIntegrity;
  metadata: StoryMetadata;
  loading: false;
  fetchedAt: number;
}

export function buildStorySnapshot(
  records: StoryRecord[],
  metadata?: StoryMetadata | null,
): StorySnapshot {
  const sorted = [...records]
    .filter((record) => Number.isFinite(Number(record?.recordIndex)))
    .sort((a, b) => a.recordIndex - b.recordIndex);
  const fullStory = getStoryPresentation(sorted, metadata).fullStory;
  const encoder = new TextEncoder();
  const computedLength = sorted.reduce(
    (acc, record) => acc + (record.payloadLength ?? encoder.encode(record.content).length),
    0,
  );

  const missing: number[] = [];
  const totalRecords = Number(metadata?.totalRecords ?? 0);
  for (let i = 0; i < totalRecords; i += 1) {
    if (!sorted.find((record) => record.recordIndex === i)) missing.push(i);
  }

  let hashMatch: boolean | null = null;
  let computedHash: string | undefined;
  if (
    missing.length === 0 &&
    totalRecords > 0 &&
    sorted.every((record) => Boolean(record.recordHash)) &&
    metadata?.recordsHead &&
    metadata.recordsHead !== ethers.ZeroHash
  ) {
    computedHash = computeStoryRecordsHead(sorted);
    hashMatch = computedHash === metadata.recordsHead;
  }

  return {
    records: sorted,
    fullStory,
    integrity: {
      missing,
      lengthMatch: metadata ? computedLength === metadata.totalPayloadLength : true,
      hashMatch,
      computedLength,
      computedHash,
    },
  };
}

export function buildStoryDataResult(
  records: StoryRecord[],
  metadata: StoryMetadata,
  fetchedAt: number,
): StoryDataResult {
  const snapshot = buildStorySnapshot(records, metadata);
  return {
    records: snapshot.records,
    fullStory: snapshot.fullStory,
    integrity: snapshot.integrity,
    metadata,
    loading: false,
    fetchedAt,
  };
}
