import { useCallback, useEffect, useState } from "react";
import { usePersonGateway } from "../../person";

const ZERO_HASH = `0x${"0".repeat(64)}`;

import type { PersonVersionLookup } from "../../../shared/model/personVersionTypes";
export type { PersonVersionLookup, PersonVersionOption, PersonVersionLookupStatus } from "../../../shared/model/personVersionTypes";

const IDLE_LOOKUP: PersonVersionLookup = {
  personHash: null,
  status: "idle",
  versions: [],
  totalVersions: 0,
};

function sameLookup(a: PersonVersionLookup, b: PersonVersionLookup): boolean {
  return (
    a.personHash === b.personHash &&
    a.status === b.status &&
    a.totalVersions === b.totalVersions &&
    a.versions.length === b.versions.length &&
    a.versions.every((version, index) => {
      const other = b.versions[index];
      return (
        version.versionIndex === other.versionIndex &&
        version.endorsementCount === other.endorsementCount &&
        version.latestTokenId === other.latestTokenId &&
        version.addedBy === other.addedBy &&
        version.timestamp === other.timestamp
      );
    })
  );
}

/**
 * Resolves the on-chain versions behind a person hash so a caller can offer
 * them as a choice instead of a free-typed index.
 *
 * An empty result is not necessarily an error: a hash derived from an identity
 * plus passphrase may simply not be on chain yet, or may belong to a different
 * passphrase than the one that recorded it.
 */
export function usePersonVersionOptions(personHash: string | null): PersonVersionLookup {
  const personGateway = usePersonGateway();
  const [lookup, setLookup] = useState<PersonVersionLookup>(IDLE_LOOKUP);
  const normalizedHash = personHash && personHash !== ZERO_HASH ? personHash : null;

  // Returning the previous value for an unchanged result keeps a caller that
  // rebuilds its gateway on every render from re-triggering this effect forever.
  const applyLookup = useCallback((next: PersonVersionLookup) => {
    setLookup((current) => (sameLookup(current, next) ? current : next));
  }, []);

  useEffect(() => {
    if (!normalizedHash) {
      applyLookup(IDLE_LOOKUP);
      return;
    }
    if (!personGateway) {
      applyLookup({ personHash: normalizedHash, status: "error", versions: [], totalVersions: 0 });
      return;
    }

    let cancelled = false;
    applyLookup({ personHash: normalizedHash, status: "loading", versions: [], totalVersions: 0 });

    void (async () => {
      try {
        const { versions, totalVersions } = await personGateway.listVersionOptions(normalizedHash);
        if (cancelled) return;
        applyLookup({ personHash: normalizedHash, status: "ready", versions, totalVersions });
      } catch {
        if (cancelled) return;
        applyLookup({ personHash: normalizedHash, status: "error", versions: [], totalVersions: 0 });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyLookup, normalizedHash, personGateway]);

  return lookup;
}
