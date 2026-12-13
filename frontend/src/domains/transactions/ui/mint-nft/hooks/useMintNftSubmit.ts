import { getTransactionErrorContext } from "@deepfamily/chain-client";
import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import {
  getFriendlyError,
  isArchivePreviewRejected,
} from "../../../../../shared/lib/errors";
import {
  classifyProtocolPassphraseRisk,
} from "../../../../../shared/crypto/passphraseStrength";
import type { PersonHashCalculatorHandle } from "../../../../person";
import type {
  ExecuteMintFlowResult,
  MintNFTErrorResultView,
  MintNFTFormValues,
  MintNFTSuccessResultView,
  MintNFTT,
  MintNftFlowArgs,
  MintPersonInfo,
} from "../model/mintNftTypes";
import { buildMintNFTSuccessResultView, toMintNFTErrorResult } from "../model/mintNftResultView";
import type { TransactionSettlement } from "../../shared/useTransactionCenterEntry";

import type { useMintDisclosureProof } from "./useMintDisclosureProof";

type GenerateDisclosureProof = ReturnType<typeof useMintDisclosureProof>["generateDisclosureProof"];

interface UseMintNftSubmitArgs {
  t: MintNFTT;
  address?: string | null;
  contract?: any;
  reader: any;
  history: number;
  onProofReady: () => void;
  allConsentsChecked: boolean;
  hasValidTarget: boolean;
  isEndorsed: boolean;
  personInfo: MintPersonInfo | null;
  personCalcRef: MutableRefObject<PersonHashCalculatorHandle | null>;
  targetPersonHash: string;
  targetVersionIndex: number;
  targetSelfSuiteId: number | null;
  didPatchCacheRef: MutableRefObject<boolean>;
  generateDisclosureProof: GenerateDisclosureProof;
  resetDisclosureProof: () => void;
  runMintNftOrThrow: (args: MintNftFlowArgs) => Promise<ExecuteMintFlowResult>;
  markVersionMinted: (args: {
    personHash: string;
    versionIndex: number;
    tokenId: string;
    receipt?: any;
  }) => void;
  onSuccess?: (tokenId: string) => void;
  setConsentError: (value: string | null) => void;
  setErrorResult: (value: MintNFTErrorResultView | null) => void;
  setSuccessResult: (value: MintNFTSuccessResultView | null) => void;
  setShowEndorseConfirm: (value: boolean) => void;
  modalOpenRef: MutableRefObject<boolean>;
  submissionAttemptRef: MutableRefObject<number>;
  settleTransaction: (outcome: TransactionSettlement) => void;
  captureSettlement: (options?: { newEntry?: boolean }) => (outcome: TransactionSettlement) => void;
}

export function useMintNftSubmit({
  t,
  address,
  contract,
  reader,
  history,
  onProofReady,
  allConsentsChecked,
  hasValidTarget,
  isEndorsed,
  personInfo,
  personCalcRef,
  targetPersonHash,
  targetVersionIndex,
  targetSelfSuiteId,
  didPatchCacheRef,
  generateDisclosureProof,
  resetDisclosureProof,
  runMintNftOrThrow,
  markVersionMinted,
  onSuccess,
  setConsentError,
  setErrorResult,
  setSuccessResult,
  setShowEndorseConfirm,
  settleTransaction,
  captureSettlement,
  modalOpenRef,
  submissionAttemptRef,
}: UseMintNftSubmitArgs) {
  const mountedRef = useRef(true);
  const runtimeScopeRef = useRef({ address, contract });
  runtimeScopeRef.current = { address, contract };
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  return useCallback(
    async (data: MintNFTFormValues) => {
      if (!mountedRef.current || !modalOpenRef.current) return;
      const attempt = ++submissionAttemptRef.current;
      const isCurrentAttempt = () =>
        mountedRef.current && modalOpenRef.current && attempt === submissionAttemptRef.current;
      const isSameScope = () =>
        runtimeScopeRef.current.address === address && runtimeScopeRef.current.contract === contract;
      const calculator = personCalcRef.current;
      if (!allConsentsChecked) {
        setConsentError(
          t("mintNFT.consentMissing", "Please confirm all required checkboxes before minting"),
        );
        return;
      }
      setConsentError(null);

      if (!calculator?.passphrasesMatch()) {
        setErrorResult(
          toMintNFTErrorResult(
            "PASSPHRASE_MISMATCH",
            t("mintNFT.passphraseMismatch", "The identity passphrases do not match"),
          ),
        );
        return;
      }

      if (
        classifyProtocolPassphraseRisk(calculator.getSecretInputs().passphrase) === "disallowed"
      ) {
        setErrorResult(
          toMintNFTErrorResult(
            "PASSPHRASE_DISALLOWED",
            t(
              "mintNFT.passphraseDisallowed",
              "This passphrase contains malformed Unicode. Re-enter the affected text.",
            ),
          ),
        );
        return;
      }

      if (!hasValidTarget) {
        setErrorResult(
          toMintNFTErrorResult(
            "INVALID_TARGET",
            t("mintNFT.targetRequired", "Please provide a valid person hash and version index"),
          ),
        );
        return;
      }

      if (!address || !contract) {
        setErrorResult(
          toMintNFTErrorResult(
            "WALLET_NOT_CONNECTED",
            t("wallet.notConnected", "Please connect your wallet"),
          ),
        );
        return;
      }

      if (!personInfo) {
        setErrorResult(
          toMintNFTErrorResult(
            "PERSON_INFO_REQUIRED",
            t("mintNFT.personInfoRequired", "Please fill in person information"),
          ),
        );
        return;
      }

      if (targetSelfSuiteId === null) {
        setErrorResult(
          toMintNFTErrorResult(
            "TARGET_ENVELOPE_HEADER_UNAVAILABLE",
            t(
              "mintNFT.targetIdentitySuiteRequired",
              "The identity suite of the target version is required for minting",
            ),
          ),
        );
        return;
      }

      if (!isEndorsed) {
        setShowEndorseConfirm(true);
        return;
      }

      // Tree nodes are keyed by the lowercase hash that chain reads return, whatever case was typed.
      const personHash = targetPersonHash.toLowerCase();
      setSuccessResult(null);
      setErrorResult(null);
      const settle = captureSettlement({ newEntry: true }) ?? settleTransaction;
      let handedOff = false;
      let transactionHash: string | undefined;

      try {
        const proof = await generateDisclosureProof({
          address,
          reader,
          versionIndex: targetVersionIndex,
          personInfo,
          formData: data,
          targetPersonHash: personHash,
          selfSuiteId: targetSelfSuiteId,
          getPassphrase: () => calculator.getSecretInputs().passphrase,
        });
        if (!isCurrentAttempt() || !isSameScope()) {
          throw Object.assign(new Error("Mint submission cancelled before wallet request"), {
            code: "ARCHIVE_PREVIEW_REJECTED",
          });
        }

        // Consume this unlock before handing the frozen public submission to the wallet.
        calculator.clearSecretInputs();
        onProofReady();

        handedOff = true;
        const mintResult = await runMintNftOrThrow({
          history,
          personHash,
          versionIndex: targetVersionIndex,
          selfSuiteId: targetSelfSuiteId,
          proofEnvelope: proof.proofEnvelope,
          publicSignals: proof.publicSignals,
          birthCutoff: proof.birthCutoff,
          profile: proof.profile,
          avatar: proof.avatar,
          storyTitle: proof.storyTitle,
          story: proof.story,
          onTransactionSubmitted: (hash) => { transactionHash = hash; },
        });

        if (mintResult.requiresEndorsement) {
          settle({ phase: "failed", error: getFriendlyError(new Error("Endorsement required"), t) });
          if (isCurrentAttempt()) setShowEndorseConfirm(true);
          return;
        }

        const successfulResult = mintResult as Extract<
          ExecuteMintFlowResult,
          { requiresEndorsement: false }
        >;
        const tokenId = successfulResult.tokenId;
        settle({ phase: "done", transactionHash: successfulResult.transactionHash, error: null });
        if (!isCurrentAttempt() || !isSameScope()) return;

        if (!didPatchCacheRef.current) {
          didPatchCacheRef.current = true;
          try {
            markVersionMinted({
              personHash,
              versionIndex: targetVersionIndex,
              tokenId,
              receipt: successfulResult.receipt,
            });
          } catch {}
        }

        if (!isCurrentAttempt() || !isSameScope()) return;
        setSuccessResult(
          buildMintNFTSuccessResultView({
            result: successfulResult,
            personHash,
            versionIndex: targetVersionIndex,
            owner: address,
          }),
        );

        onSuccess?.(tokenId);
      } catch (error) {
        const context = getTransactionErrorContext(error);
        const knownHash = context.transactionHash ?? transactionHash;
        const transactionConfirmed = context.transactionConfirmed === true;
        const verificationFailure = transactionConfirmed ? context.verificationFailure ?? "mismatch" : undefined;
        if (!isCurrentAttempt() && transactionConfirmed && knownHash) {
          settle({ phase: "done", transactionHash: knownHash, error: null });
          return;
        }
        if (isArchivePreviewRejected(error) || (!isCurrentAttempt() && !handedOff)) {
          const cancellation = Object.assign(new Error("Mint submission cancelled before wallet request"), {
            code: "ARCHIVE_PREVIEW_REJECTED",
          });
          settle({ phase: "failed", error: getFriendlyError(cancellation, t) });
          return;
        }
        const original = getFriendlyError(error, t);
        const friendly = transactionConfirmed
          ? { ...original, message: verificationFailure === "read"
            ? t(
              "mintNFT.detailsReadFailed",
              "The mint transaction is confirmed. Refresh the page to load its details.",
            )
            : t(
              "mintNFT.verificationMismatch",
              "The retrieved data did not pass verification. Check the transaction details.",
            ), retryable: false }
          : original;
        settle({ phase: "failed", transactionHash: knownHash, error: friendly });
        if (!isCurrentAttempt() || !isSameScope()) return;
        setErrorResult({
          type: friendly.reason || friendly.type || "UNKNOWN_ERROR",
          message: friendly.message,
          details: [friendly.details, knownHash ? `${t("transaction.rowTransaction", "Transaction")}: ${knownHash}` : ""].filter(Boolean).join("\n"),
          retryable: friendly.retryable,
          transactionHash: knownHash,
          transactionConfirmed,
          verificationFailure,
        });
      } finally {
        if (isCurrentAttempt()) resetDisclosureProof();
      }
    },
    [
      address,
      allConsentsChecked,
      contract,
      reader,
      history,
      onProofReady,
      captureSettlement,
      didPatchCacheRef,
      generateDisclosureProof,
      hasValidTarget,
      isEndorsed,
      markVersionMinted,
      modalOpenRef,
      onSuccess,
      personCalcRef,
      personInfo,
      resetDisclosureProof,
      runMintNftOrThrow,
      setConsentError,
      setErrorResult,
      setShowEndorseConfirm,
      setSuccessResult,
      settleTransaction,
      submissionAttemptRef,
      t,
      targetPersonHash,
      targetSelfSuiteId,
      targetVersionIndex,
    ],
  );
}
