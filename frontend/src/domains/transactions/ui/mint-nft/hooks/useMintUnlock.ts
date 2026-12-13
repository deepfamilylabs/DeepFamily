import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Contract } from "ethers";
import { classifyProtocolPassphraseRisk } from "../../../../../shared/crypto/passphraseStrength";
import type { PersonHashCalculatorHandle } from "../../../../person";
import type { MintNFTT } from "../model/mintNftTypes";
import { IDENTITY_MASK } from "../model/mintProfile";

/** The calculator's local hash only opens the editor. The proof worker derives and checks it again. */
export function useMintUnlock({
  t,
  reader,
  personCalcRef,
  targetPersonHash,
  resetDraft,
}: {
  t: MintNFTT;
  reader: Contract | null;
  personCalcRef: RefObject<PersonHashCalculatorHandle | null>;
  targetPersonHash: string;
  resetDraft: () => void;
}) {
  const [computedHash, setComputedHash] = useState("");
  const [history, setHistory] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [revision, setRevision] = useState(0);
  const attempt = useRef(0);

  const cancelRequest = useCallback(() => {
    attempt.current++;
  }, []);
  const invalidate = useCallback(() => {
    cancelRequest();
    setPending(false);
    setHistory(null);
    setError("");
  }, [cancelRequest]);

  const resetUnlock = useCallback(() => {
    invalidate();
    setRevision((value) => value + 1);
    setComputedHash("");
  }, [invalidate]);

  const lock = useCallback(() => {
    resetUnlock();
    resetDraft();
  }, [resetUnlock, resetDraft]);

  useEffect(() => {
    window.addEventListener("pagehide", lock);
    return () => {
      cancelRequest();
      window.removeEventListener("pagehide", lock);
    };
  }, [cancelRequest, lock]);

  const unlock = async () => {
    const calc = personCalcRef.current;
    if (!reader || !calc || pending) return;
    if (!calc.passphrasesMatch()) {
      setError(t("mintNFT.passphraseMismatch", "The identity passphrases do not match"));
      return;
    }
    if (classifyProtocolPassphraseRisk(calc.getSecretInputs().passphrase) === "disallowed") {
      setError(
        t(
          "mintNFT.passphraseDisallowed",
          "This passphrase contains malformed Unicode. Re-enter the affected text.",
        ),
      );
      return;
    }
    if (!computedHash || computedHash.toLowerCase() !== targetPersonHash.toLowerCase()) {
      setError(
        t(
          "mintNFT.personHashMismatch",
          "The identity details or passphrase do not match the selected record.",
        ),
      );
      return;
    }
    const request = ++attempt.current;
    setError("");
    setPending(true);
    try {
      const mask = Number(await reader.cumulativeDisclosureMaskByPerson(targetPersonHash));
      if (!Number.isInteger(mask) || mask < 0 || mask > IDENTITY_MASK)
        throw new Error("Invalid disclosure history");
      if (request === attempt.current) setHistory(mask);
    } catch {
      if (request === attempt.current)
        setError(t("mintNFT.historyError", "Could not read disclosure history. Try again."));
    } finally {
      if (request === attempt.current) setPending(false);
    }
  };

  return {
    computedHash,
    setComputedHash,
    invalidate,
    unlock,
    lock,
    resetUnlock,
    revision,
    history,
    pending,
    error,
  };
}
