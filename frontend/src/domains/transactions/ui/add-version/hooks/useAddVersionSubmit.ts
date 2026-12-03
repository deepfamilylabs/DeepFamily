import { ethers } from "ethers";
import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import {
  ZERO_BYTES32,
  computeVersionHash,
} from "@deepfamily/protocol-core";
import type { PersonHashCalculatorHandle } from "../../../../person";
import type { AddVersionProofStep } from "./usePersonCommitmentProof";
import { getReadonlyProvider } from "../../../../../shared/clients/providerRegistry";
import { terminateCryptoWorkerIfIdle } from "../../../../../shared/workers/cryptoWorkerClient";
import { terminateZkWorkerIfIdle } from "../../../../../shared/workers/zkWorkerClient";
import { readConfirmedDetails, getTransactionErrorContext } from "@deepfamily/chain-client";
import { assertNewPersonVersion, verifyConfirmedVersion } from "../../../services/addVersionVerification";
import { getFriendlyError, sanitizeErrorForLogging } from "../../../../../shared/lib/errors";
import type { ProofEnvelope } from "../../../../../shared/zk/zk";
import { addVersionSchema } from "../model/addVersionSchema";
import {
  buildAddVersionSuccessResultView,
  toAddVersionErrorResult,
} from "../model/addVersionResultView";
import {
  ADD_VERSION_SCOPE_CHANGED,
  addVersionScopeChangedError,
  assertAddVersionTransactionScope,
  createAddVersionTransactionScope,
  type AddVersionTransactionScope,
} from "../model/addVersionTransactionScope";
import type {
  AddVersionErrorResultView,
  AddVersionFormData,
  AddVersionFormInput,
  AddVersionPublicSignals,
  AddVersionResult,
  AddVersionSuccessResultView,
  AddVersionT,
  IdentityMaterial,
} from "../model/addVersionTypes";

interface UseAddVersionSubmitArgs {
  t: AddVersionT;
  signer?: ethers.Signer | null;
  ensureTransactionAuthorization: (account: string, chainId: number, assertActive?: () => void) => Promise<void>;
  isContractReady: boolean;
  rpcUrl: string;
  chainId: number;
  contractAddress: string;
  readerAddress: string;
  allConsentsChecked: boolean;
  personCalcRef: MutableRefObject<PersonHashCalculatorHandle | null>;
  fatherCalcRef: MutableRefObject<PersonHashCalculatorHandle | null>;
  motherCalcRef: MutableRefObject<PersonHashCalculatorHandle | null>;
  resolveIdentityMaterial: (
    calc: PersonHashCalculatorHandle | null,
  ) => Promise<IdentityMaterial | null>;
  generatePersonCommitmentProof: (args: {
    personData: IdentityMaterial["personData"];
    fatherData: IdentityMaterial["personData"] | null;
    motherData: IdentityMaterial["personData"] | null;
    submitterAddress: string;

  }) => Promise<{ proof: ProofEnvelope; publicSignals: AddVersionPublicSignals }>;
  setProofStep: (value: AddVersionProofStep) => void;
  runAddVersionOrThrow: (args: {
    proof: ProofEnvelope;
    publicSignals: AddVersionPublicSignals;
    fatherVersionIndex: number;
    motherVersionIndex: number;

  }) => Promise<AddVersionResult>;

  toastSuccess: (message: string) => void;
  toastError: (message: string) => void;
  invalidateByTx: (args: any) => void;
  onSuccess?: (result: any) => void;
  setConsentError: (value: string | null) => void;
  setErrorResult: (value: AddVersionErrorResultView | null) => void;
  setSuccessResult: (value: AddVersionSuccessResultView | null) => void;
  setIsSubmitting: (value: boolean) => void;
  submissionPackageRef: MutableRefObject<RetryableAddVersionSubmission | null>;
  submissionAttemptRef?: MutableRefObject<number>;
  /** Cleared secret inputs must be reviewed again before rebuilding a discarded package. */
  onSubmissionDiscarded?: () => void;

  /** Records the outcome even if this modal is gone by the time it lands. */
  settleTransaction: (outcome: {
    phase: "done" | "failed";
    transactionHash?: string;
    error?: any;
  }) => void;
  captureSettlement?: () => UseAddVersionSubmitArgs["settleTransaction"];
}

export interface RetryableAddVersionSubmission {
  draftKey: string;
  scope: AddVersionTransactionScope;
  confirmationRpcUrl: string;
  args: {
    proof: ProofEnvelope;
    publicSignals: AddVersionPublicSignals;
    fatherVersionIndex: number;
    motherVersionIndex: number;

  };


  personHash: string;
  fatherHash: string;
  motherHash: string;
  broadcastConfirmed: boolean;
}

function copyProofEnvelope(value: ProofEnvelope): ProofEnvelope {
  return {
    circuitId: value.circuitId,
    proofEncodingId: value.proofEncodingId,
    proofData: value.proofData,
  };
}

function copyAddVersionPublicSignals(value: AddVersionPublicSignals): AddVersionPublicSignals {
  return {
    identityCommitment: value.identityCommitment,
    fatherIdentityCommitment: value.fatherIdentityCommitment,
    motherIdentityCommitment: value.motherIdentityCommitment,
    submitterAndSelfSuiteId: value.submitterAndSelfSuiteId,

  };
}

function publicIdentitySnapshot(calc: PersonHashCalculatorHandle | null) {
  const value = calc?.getPublicFormData();
  if (!value?.fullName) return null;
  // The frozen package keeps the resolved commitments. Clearing passphrase inputs also
  // clears their previews; an explicit choice of another identity invalidates the package.
  const { fullName, gender, birthYear, birthMonth, birthDay, isBirthBC } = value;
  return { fullName, gender, birthYear, birthMonth, birthDay, isBirthBC };
}

function buildDraftKey(input: {
  data: AddVersionFormData;
  person: PersonHashCalculatorHandle | null;
  father: PersonHashCalculatorHandle | null;
  mother: PersonHashCalculatorHandle | null;
}): string {
  return ethers.id(JSON.stringify({
    data: input.data,
    person: publicIdentitySnapshot(input.person),
    father: publicIdentitySnapshot(input.father),
    mother: publicIdentitySnapshot(input.mother),
  }));
}

function isDefinitelyNotRetryable(error: unknown): boolean {
  const value = error && typeof error === "object" ? (error as Record<string, any>) : {};
  if (value.transactionReconciliationFinal === true || getTransactionErrorContext(error).transactionConfirmed === true)
    return true;
  const code = value.code ?? value.error?.code;
  const reason = String(value.reason ?? value.shortMessage ?? value.message ?? "");
  return (
    code === "INSUFFICIENT_FUNDS" ||
    code === "CALL_EXCEPTION" ||
    code === ADD_VERSION_SCOPE_CHANGED ||
    code === "TRANSACTION_RECONCILIATION_MISMATCH" ||
    reason.includes("DuplicateVersion")
  );
}

export function useAddVersionSubmit({
  t,
  signer,
  ensureTransactionAuthorization,
  isContractReady,
  rpcUrl,
  chainId,
  contractAddress,
  readerAddress,
  allConsentsChecked,
  personCalcRef,
  fatherCalcRef,
  motherCalcRef,
  resolveIdentityMaterial,

  generatePersonCommitmentProof,
  setProofStep,
  runAddVersionOrThrow,

  toastSuccess,
  toastError,
  invalidateByTx,
  onSuccess,
  setConsentError,
  setErrorResult,
  setSuccessResult,
  setIsSubmitting,
  submissionPackageRef,
  submissionAttemptRef,
  onSubmissionDiscarded,

  settleTransaction,
  captureSettlement,
}: UseAddVersionSubmitArgs) {
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const latestRuntimeScopeRef = useRef({
    signer,
    chainId,
    contractAddress,
    readerAddress,
  });
  latestRuntimeScopeRef.current = { signer, chainId, contractAddress, readerAddress };

  return useCallback(
    async (data: AddVersionFormInput) => {
      const attempt = submissionAttemptRef?.current;
      const isCurrentAttempt = () =>
        mountedRef.current && attempt === submissionAttemptRef?.current;
      const assertCurrentAttempt = () => {
        if (!isCurrentAttempt()) {
          throw Object.assign(new Error("Add Version submission was cancelled before handoff"), {
            code: "ADD_VERSION_PREVIEW_REJECTED",
          });
        }
      };
      if (!isCurrentAttempt()) return;
      if (!allConsentsChecked) {
        setConsentError(
          t(
            "addVersion.consentMissing",
            "Please confirm all required checkboxes before submitting",
          ),
        );
        return;
      }
      setConsentError(null);

      if (
        !signer ||
        !isContractReady ||
        !rpcUrl ||
        !contractAddress ||
        !readerAddress ||
        chainId <= 0
      ) {
        setErrorResult(
          toAddVersionErrorResult(
            "WALLET_NOT_CONNECTED",
            t("wallet.notConnected", "Please connect a supported wallet and network"),
          ),
        );
        return;
      }

      const processedData = addVersionSchema.parse(data);
      if (!personCalcRef.current?.getPublicFormData().fullName) {
        setErrorResult(
          toAddVersionErrorResult(
            "PERSON_INFO_REQUIRED",
            t("addVersion.personInfoRequired", "Please fill in person information"),
          ),
        );
        return;
      }
      const draftKey = buildDraftKey({
        data: processedData,
        person: personCalcRef.current,
        father: fatherCalcRef.current,
        mother: motherCalcRef.current,
      });
      const settle = captureSettlement?.() ?? settleTransaction;

      setSuccessResult(null);
      setErrorResult(null);
      setIsSubmitting(true);
      setProofStep(submissionPackageRef.current ? "handoff" : "authorizing");

      let personIdentity: IdentityMaterial | null = null;
      let fatherIdentity: IdentityMaterial | null = null;
      let motherIdentity: IdentityMaterial | null = null;


      let cryptoWorkStarted = false;
      let zkWorkStarted = false;
      let cryptoWorkerReleased = false;
      let zkWorkerReleased = false;
      let activeSubmission: RetryableAddVersionSubmission | null = null;
      let handedOff = false;
      let confirmedTransactionHash: string | null = null;

      const submitPrepared = async (submission: RetryableAddVersionSubmission) => {
        assertCurrentAttempt();
        const assertCurrentScope = async () => {
          const current = latestRuntimeScopeRef.current;
          if (!current.signer) throw addVersionScopeChangedError();
          await assertAddVersionTransactionScope({
            expected: submission.scope,
            chainId: current.chainId,
            contractAddress: current.contractAddress,
            readerAddress: current.readerAddress,
            signer: current.signer,
          });
        };

        await assertCurrentScope();
        assertCurrentAttempt();
        setProofStep("handoff");
        handedOff = true;
        const result = await runAddVersionOrThrow(submission.args);
        // A receipt now proves this exact package is on-chain. Never retry it,
        // even if a subsequent Reader check fails.
        submission.broadcastConfirmed = true;
        confirmedTransactionHash = result.transactionHash;
        const finishCancelledConfirmation = () => {
          if (isCurrentAttempt()) return false;
          // Closing cancels local completion, but an exact confirmed transaction
          // still belongs in its original public transaction record.
          settle({ phase: "done", transactionHash: result.transactionHash });
          return true;
        };
        if (finishCancelledConfirmation()) return;
        await readConfirmedDetails(result.transactionHash, assertCurrentScope);
        if (finishCancelledConfirmation()) return;

        const confirmationProvider = getReadonlyProvider(
          submission.confirmationRpcUrl,
          submission.scope.chainId,
        );
        await verifyConfirmedVersion({
          runner: confirmationProvider,
          contractAddress: submission.scope.contractAddress,
          readerAddress: submission.scope.readerAddress,
          result,
          expectedPersonHash: submission.personHash,
          expectedFatherHash: submission.fatherHash,
          expectedMotherHash: submission.motherHash,
          expectedFatherVersionIndex: submission.args.fatherVersionIndex,
          expectedMotherVersionIndex: submission.args.motherVersionIndex,
          expectedSubmitter: submission.scope.submitterAddress,
        });
        if (finishCancelledConfirmation()) return;
        await readConfirmedDetails(result.transactionHash, assertCurrentScope);
        if (finishCancelledConfirmation()) return;
        if (isCurrentAttempt() && submissionPackageRef.current === submission) {
          submissionPackageRef.current = null;
        }

        toastSuccess(t("contract.addVersionSuccess", "Person version added successfully"));
        settle({ phase: "done", transactionHash: result.transactionHash });
        if (isCurrentAttempt()) {
          setSuccessResult(buildAddVersionSuccessResultView(result));
          setProofStep("");
        }
        invalidateByTx({
          events: { PersonVersionAdded: result.events?.PersonVersionAdded || null },
          hints: { personHash: result.hash, versionIndex: result.index },
        });
        if (isCurrentAttempt()) onSuccess?.(result);
      };

      try {
        const existingSubmission = submissionPackageRef.current;
        if (existingSubmission) {
          activeSubmission = existingSubmission;
          if (existingSubmission.draftKey !== draftKey) {
            submissionPackageRef.current = null;
            onSubmissionDiscarded?.();
            throw new Error(
              t(
                "addVersion.changedAfterPreparation",
                "The identity or parent reference changed after preparation. Re-enter the identity passphrases and submit again to build a new proof.",
              ),
            );
          }
          await submitPrepared(existingSubmission);
          return;
        }

        const submitterAddress = await signer.getAddress();
        assertCurrentAttempt();
        const scope = createAddVersionTransactionScope({
          chainId,
          contractAddress,
          readerAddress,
          submitterAddress,
        });

        // Finish wallet permission prompts before deriving secrets or building
        // a proof bound to the submitter. Restored MetaMask sessions renew once.
        await ensureTransactionAuthorization(submitterAddress, chainId, assertCurrentAttempt);
        assertCurrentAttempt();
        const current = latestRuntimeScopeRef.current;
        if (!current.signer) throw addVersionScopeChangedError();
        await assertAddVersionTransactionScope({ expected: scope, ...current, signer: current.signer });
        assertCurrentAttempt();

        // Application-level KDF concurrency is deliberately one: each awaited
        // identity job finishes before the next role is sent to the worker.
        setProofStep("preparing");
        cryptoWorkStarted = true;
        personIdentity = await resolveIdentityMaterial(personCalcRef.current);
        assertCurrentAttempt();
        if (!personIdentity) {
          throw new Error(t("addVersion.personInfoRequired", "Please fill in person information"));
        }
        fatherIdentity = await resolveIdentityMaterial(fatherCalcRef.current);
        assertCurrentAttempt();
        motherIdentity = await resolveIdentityMaterial(motherCalcRef.current);
        assertCurrentAttempt();
        if (!fatherIdentity && processedData.fatherVersionIndex !== 0) {
          throw new Error("A father version index requires complete father identity fields");
        }
        if (!motherIdentity && processedData.motherVersionIndex !== 0) {
          throw new Error("A mother version index requires complete mother identity fields");
        }

        const fatherHash = fatherIdentity?.personHash ?? ZERO_BYTES32;
        const motherHash = motherIdentity?.personHash ?? ZERO_BYTES32;
        const versionHash = computeVersionHash({
          personHash: personIdentity.personHash,
          fatherHash,
          fatherVersionIndex: processedData.fatherVersionIndex,
          motherHash,
          motherVersionIndex: processedData.motherVersionIndex,
        });

        // Reject an existing relationship before starting the prover.
        await assertNewPersonVersion({
          contractAddress: scope.contractAddress,
          runner: getReadonlyProvider(rpcUrl, chainId),
          personHash: personIdentity.personHash,
          versionHash,
        });
        assertCurrentAttempt();

        zkWorkStarted = true;
        const { proof, publicSignals } = await generatePersonCommitmentProof({
          personData: personIdentity.personData,
          fatherData: fatherIdentity?.personData ?? null,
          motherData: motherIdentity?.personData ?? null,
          submitterAddress: scope.submitterAddress,

        }).then((generated) => ({
          proof: copyProofEnvelope(generated.proof),
          publicSignals: copyAddVersionPublicSignals(generated.publicSignals),
        }));
        assertCurrentAttempt();
        // Freeze the exact public transaction material before clearing secrets.
        // RPC timeout/re-sign/replacement retries reuse this same package and
        // therefore reuse the same identity proof.
        const submission: RetryableAddVersionSubmission = {
          draftKey,
          scope,
          confirmationRpcUrl: rpcUrl,
          args: {
            proof,
            publicSignals,
            fatherVersionIndex: processedData.fatherVersionIndex,
            motherVersionIndex: processedData.motherVersionIndex,
          },


          personHash: personIdentity.personHash,
          fatherHash,
          motherHash,
          broadcastConfirmed: false,
        };
        assertCurrentAttempt();
        activeSubmission = submission;
        submissionPackageRef.current = submission;

        // Clear private inputs before the wallet request. Retries use the public package.

        personCalcRef.current?.clearSecretInputs();
        fatherCalcRef.current?.clearSecretInputs();
        motherCalcRef.current?.clearSecretInputs();
        personIdentity = null;
        fatherIdentity = null;
        motherIdentity = null;


        cryptoWorkerReleased = terminateCryptoWorkerIfIdle();
        zkWorkerReleased = terminateZkWorkerIfIdle();
        await submitPrepared(submission);
      } catch (error) {
        const context = getTransactionErrorContext(error);
        const transactionHash = context.transactionHash ?? confirmedTransactionHash ?? undefined;
        const transactionConfirmed = confirmedTransactionHash !== null || context.transactionConfirmed === true;
        const verificationFailure = transactionConfirmed ? context.verificationFailure ?? "mismatch" : undefined;
        if (!isCurrentAttempt() && transactionConfirmed && transactionHash) {
          settle({ phase: "done", transactionHash, error: null });
          return;
        }
        const retained = submissionPackageRef.current;
        if (
          isCurrentAttempt() &&
          retained !== null &&
          retained === activeSubmission &&
          (retained.broadcastConfirmed || isDefinitelyNotRetryable(error))
        ) {
          submissionPackageRef.current = null;
          onSubmissionDiscarded?.();
        }
        if (
          (error as any)?.code === "ADD_VERSION_PREVIEW_REJECTED" ||
          (!isCurrentAttempt() && !handedOff)
        ) {
          const cancellation = Object.assign(
            new Error("Add Version submission cancelled before wallet request"),
            { code: "ADD_VERSION_PREVIEW_REJECTED" },
          );
          settle({ phase: "failed", error: getFriendlyError(cancellation, t) });
          if (isCurrentAttempt()) setProofStep("");
          return;
        }
        const original = getFriendlyError(error, t);
        const friendly = transactionConfirmed
          ? {
              ...original,
              message: verificationFailure === "read"
                ? t(
                    "addVersion.detailsReadFailed",
                    "The version transaction is confirmed. Refresh the page to load its details.",
                  )
                : t(
                    "addVersion.verificationMismatch",
                    "The transaction is confirmed, but the retrieved data did not pass verification. Check the transaction details.",
                  ),
              retryable: false,
            }
          : original;
        settle({ phase: "failed", transactionHash, error: friendly });
        if (!isCurrentAttempt()) return;
        console.error("Add version failed:", sanitizeErrorForLogging(error));
        toastError(
          transactionConfirmed
            ? friendly.message
            : t("contract.addVersionFailed", "Failed to add person version") + ": " + friendly.message,
        );
        if (isCurrentAttempt()) {
          setErrorResult({
            type: friendly.type || "UNKNOWN_ERROR",
            message: friendly.message,
            details: [
              friendly.details,
              transactionHash ? `${t("transaction.rowTransaction", "Transaction")}: ${transactionHash}` : "",
            ].filter(Boolean).join("\n"),
            retryable: friendly.retryable,
            transactionHash,
            transactionConfirmed,
            verificationFailure,
          });
          setProofStep("");
        }
      } finally {

        personIdentity = null;
        fatherIdentity = null;
        motherIdentity = null;


        if (cryptoWorkStarted && !cryptoWorkerReleased) terminateCryptoWorkerIfIdle();
        if (zkWorkStarted && !zkWorkerReleased) terminateZkWorkerIfIdle();
        if (isCurrentAttempt()) setIsSubmitting(false);
      }
    },
    [
      allConsentsChecked,

      captureSettlement,

      chainId,
      contractAddress,
      fatherCalcRef,
      generatePersonCommitmentProof,
      invalidateByTx,
      isContractReady,
      motherCalcRef,
      onSuccess,
      onSubmissionDiscarded,
      personCalcRef,
      readerAddress,
      rpcUrl,
      resolveIdentityMaterial,
      runAddVersionOrThrow,
      setConsentError,
      setErrorResult,
      setIsSubmitting,
      setProofStep,
      setSuccessResult,
      settleTransaction,
      signer,
      ensureTransactionAuthorization,
      submissionPackageRef,
      submissionAttemptRef,
      t,
      toastError,
      toastSuccess,
    ],
  );
}
