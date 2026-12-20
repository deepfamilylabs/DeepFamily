import type { VersionStructFields } from "./personDetailParsers";
import { chainUint, safeIndex } from "./chainUint";

type Uint = string | number | bigint;

/** Decimal strings keep IDs exact in query results and persisted nodes. */
export function mintState(latest: Uint) {
  const latestTokenId = String(chainUint(latest));
  return { latestTokenId, isMinted: hasToken(latestTokenId) };
}

export function hasToken(id?: Uint | null): boolean {
  if (id == null) return false;
  const value = String(id);
  return value !== "" && value !== "0";
}

export function hasPin(id?: Uint | null): boolean {
  return hasToken(id);
}

export function versionTokens(latest: Uint, pin: Uint) {
  const minted = mintState(latest);
  const pinnedTokenId = String(chainUint(pin));
  const isPinned = hasPin(pinnedTokenId);
  return {
    ...minted,
    pinnedTokenId,
    isPinned,
    displayTokenId: isPinned ? pinnedTokenId : minted.latestTokenId,
  };
}

type VersionStatsRow = {
  versionIndex: Uint;
  endorsementCount: Uint;
  latestTokenId: Uint;
  tokenCount: Uint;
  pinnedTokenId: Uint;
};

export function versionStatsPage({ items }: { items: readonly VersionStatsRow[] }) {
  return Array.from(items, (row) => {
    if (row.pinnedTokenId == null) throw new Error("Incomplete version stats");
    return {
      versionIndex: safeIndex(row.versionIndex),
      endorsementCount: chainUint(row.endorsementCount),
      tokenCount: chainUint(row.tokenCount),
      ...versionTokens(row.latestTokenId, row.pinnedTokenId),
    };
  });
}

export type VersionStats = ReturnType<typeof versionStatsPage>[number];

export type PersonVersionRow = Omit<VersionStructFields, "versionIndex"> & {
  versionIndex: number;
  endorsementCount: number | string;
  /** Absent when the separate statistics call failed. */
  stats?: VersionStats;
};

export function hasEndorsedVersion(current?: Uint, target?: Uint) {
  return (
    current != null && target != null && BigInt(target) > 0n && BigInt(current) === BigInt(target)
  );
}

/** A zero target means contributor only for an active endorsement. */
export function endorsementTarget(token: Uint) {
  const tokenId = String(chainUint(token));
  return hasToken(tokenId)
    ? { kind: "nft" as const, tokenId }
    : { kind: "contributor" as const };
}

type Candidate = { versionIndex: number; endorsementCount: number | string };

export function pickBestVersionIndex(versions: readonly Candidate[]): number | null {
  let best: Candidate | undefined;
  for (const candidate of versions) {
    const count = BigInt(candidate.endorsementCount);
    if (
      !best ||
      count > BigInt(best.endorsementCount) ||
      (count === BigInt(best.endorsementCount) && candidate.versionIndex < best.versionIndex)
    )
      best = candidate;
  }
  return best?.versionIndex ?? null;
}
