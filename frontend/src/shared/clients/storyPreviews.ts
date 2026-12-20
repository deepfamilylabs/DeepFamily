import type { StoryMetadata } from "../model/graph";
import { biographyAt, parseStoryMetadata, type StorySummary } from "./familyBatches";
import { lostBlock, type Snapshot } from "./readSnapshot";

export type StoryPreview = {
  storyMetadata: StoryMetadata;
  nftPublicStory?: string;
  nftPublicStoryTitle?: string;
  biographyUnavailable?: boolean;
};

/** One snapshot for counts and verified mint biographies. Ordinary records stay on demand. */
export async function storyPreviewsAt(
  snapshot: Snapshot,
  tokenIds: string[],
  biographies: ReadonlySet<string>,
  cancelled?: () => boolean,
) {
  const result = new Map<string, StoryPreview>();
  const ids = [...new Set(tokenIds)];
  for (let i = 0; i < ids.length; i += 100) {
    if (cancelled?.()) throw new Error("Story preview cancelled");
    const batch = ids.slice(i, i + 100);
    const summaries: StorySummary[] = await snapshot.call("getStorySummaries", batch);
    if (summaries.length !== batch.length) throw new Error("Incomplete story summaries");
    if (cancelled?.()) throw new Error("Story preview cancelled");
    await Promise.all(
      summaries.map(async ({ state, initial }, index) => {
        const id = batch[index];
        const storyMetadata = parseStoryMetadata(state, initial);
        const preview: StoryPreview = { storyMetadata };
        result.set(id, preview);
        if (!initial || storyMetadata.biographyPayloadLength === undefined || !biographies.has(id))
          return;
        try {
          Object.assign(preview, await biographyAt(snapshot, id, initial));
        } catch (error) {
          if (lostBlock(error)) throw error;
          preview.biographyUnavailable = true;
        }
      }),
    );
  }
  return result;
}
