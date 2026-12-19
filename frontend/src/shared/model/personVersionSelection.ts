import type { PersonVersionOption } from "./personVersionTypes";
import { pickBestVersionIndex } from "./versionView";

/**
 * The version a contributor is most likely to mean: the one the community has
 * backed hardest. Ties fall to the earliest recorded version so the choice is
 * deterministic rather than dependent on page order.
 */
export function preferredPersonVersion(
  versions: PersonVersionOption[],
): PersonVersionOption | undefined {
  const best = pickBestVersionIndex(versions);
  return versions.find((version) => version.versionIndex === best);
}
