import type { NodeData } from "../../../shared/model";
import type { VersionEndorsement } from "../api/treeReadGateway";
import { isMeaningfulHash, pickBestVersionIndex, type SpouseIdentity } from "../selectors";

export interface ResolvedSpouseVersion {
  versionIndex: number;
  tokenId: string;
}

// Distinct parent references (father/mother) recorded by the given nodes, as (hash, rawVersion).
// nodeIds is normally the reachable descendant set, so this yields exactly the co-parents (spouses)
// of the traversed people — one layer, not the married-in ancestor chain (scanning all of nodesData
// would recurse into spouses-of-spouses as they get fetched). rawVersion may be 0 (the unversioned
// sentinel). Deduped by hash+version.
export function collectParentRefs(
  nodesData: Record<string, NodeData>,
  nodeIds: Iterable<string>,
): SpouseIdentity[] {
  const seen = new Set<string>();
  const refs: SpouseIdentity[] = [];
  const add = (hash: string | undefined, version: number | string | undefined) => {
    if (!isMeaningfulHash(hash)) return;
    const numericVersion = version === undefined ? 0 : Number(version);
    const versionIndex =
      Number.isSafeInteger(numericVersion) && numericVersion >= 0 ? numericVersion : 0;
    const key = `${hash.toLowerCase()}-v-${versionIndex}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ personHash: hash, versionIndex });
  };
  for (const id of nodeIds) {
    const node = nodesData[id];
    if (!node) continue;
    add(node.fatherHash, node.fatherVersionIndex);
    add(node.motherHash, node.motherVersionIndex);
  }
  return refs;
}

// Resolve an unversioned (v0) co-parent reference to a concrete, fetchable version: the highest-
// endorsed version of that person (ties → smallest version, matching the graph's chooseBestVersion
// rule). Returns the version + its tokenId, or null when the person has no on-chain versions.
export async function resolveBestSpouseVersion(
  personHash: string,
  listVersionEndorsements: (personHash: string) => Promise<VersionEndorsement[]>,
): Promise<ResolvedSpouseVersion | null> {
  const versions = await listVersionEndorsements(personHash);
  const best = pickBestVersionIndex(versions);
  if (best == null) return null;
  const match = versions.find((version) => version.versionIndex === best);
  return match ? { versionIndex: match.versionIndex, tokenId: match.tokenId } : null;
}

export interface SpouseEnrichmentPlan {
  // Concrete (personHash, versionIndex) pairs that still need fetching.
  targets: SpouseIdentity[];
  // hashLower → resolved version, to fold into the resolution cache so views can map v0 → version.
  newResolutions: Array<[string, number]>;
  // hashLower with no fetchable version, to remember and stop re-resolving.
  newUnresolvable: string[];
}

// Turn raw parent references into a concrete fetch plan: resolve v0 references to a best version
// (consulting/extending the resolution cache, skipping ones already known unresolvable), drop
// already-fetched targets, and dedupe. Pure aside from the injected resolveBestVersion RPC, so the
// effect can stay thin and this stays unit-testable.
export async function planSpouseEnrichment(params: {
  parentRefs: SpouseIdentity[];
  isFetched: (personHash: string, versionIndex: number) => boolean;
  resolution: ReadonlyMap<string, number>;
  unresolvable: ReadonlySet<string>;
  resolveBestVersion: (personHash: string) => Promise<ResolvedSpouseVersion | null>;
}): Promise<SpouseEnrichmentPlan> {
  const { parentRefs, isFetched, resolution, unresolvable, resolveBestVersion } = params;
  const targets: SpouseIdentity[] = [];
  const targetSeen = new Set<string>();
  const newResolutions: Array<[string, number]> = [];
  const newUnresolvable: string[] = [];
  const resolvedThisRun = new Map<string, number>();
  const failedThisRun = new Set<string>();

  for (const ref of parentRefs) {
    const hashLower = ref.personHash.toLowerCase();
    let version = ref.versionIndex;
    if (version === 0) {
      const known = resolution.get(hashLower) ?? resolvedThisRun.get(hashLower);
      if (known != null) {
        version = known;
      } else if (unresolvable.has(hashLower) || failedThisRun.has(hashLower)) {
        continue;
      } else {
        const resolved = await resolveBestVersion(ref.personHash);
        if (!resolved) {
          failedThisRun.add(hashLower);
          newUnresolvable.push(hashLower);
          continue;
        }
        version = resolved.versionIndex;
        resolvedThisRun.set(hashLower, version);
        newResolutions.push([hashLower, version]);
      }
    }
    if (isFetched(ref.personHash, version)) continue;
    const id = `${hashLower}-v-${version}`;
    if (targetSeen.has(id)) continue;
    targetSeen.add(id);
    targets.push({ personHash: ref.personHash, versionIndex: version });
  }

  return { targets, newResolutions, newUnresolvable };
}
