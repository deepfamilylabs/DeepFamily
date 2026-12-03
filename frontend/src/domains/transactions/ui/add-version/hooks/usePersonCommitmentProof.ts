import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_IDENTITY_SUITE_ID, formatGroth16ProofForContract, type PersonData } from "../../../../../shared/zk/zk";
import { decodePersonRelationPublicSignals } from "../../../../../shared/zk/publicSignalSpecs";
import { PERSON_RELATION_PROOF_DESCRIPTOR } from "../../../../../shared/zk/proofDescriptors";
import { zkWorkerCall } from "../../../../../shared/workers/zkWorkerClient";
import type { AddVersionT } from "../model/addVersionTypes";

interface GeneratePersonCommitmentProofArgs {
  personData: PersonData;
  fatherData: PersonData | null;
  motherData: PersonData | null;
  submitterAddress: string;
}

/** Where the add-version work is, as a step the timeline can place. */
export type AddVersionProofStep =
  | ""
  | "authorizing"
  | "preparing"
  | "generating"
  | "verifying"
  /** The frozen package has been handed to the flow; not yet on chain. */
  | "handoff";

export function usePersonCommitmentProof(t: AddVersionT) {
  const [proofStep, setProofStep] = useState<AddVersionProofStep>("");
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
    };
  }, []);

  const reset = useCallback(() => {
    generationRef.current += 1;
    setProofStep("");
  }, []);

  const generatePersonCommitmentProof = useCallback(
    async ({
      personData,
      fatherData,
      motherData,
      submitterAddress,
    }: GeneratePersonCommitmentProofArgs) => {
      const generation = ++generationRef.current;
      const assertCurrent = () => {
        if (!mountedRef.current || generationRef.current !== generation) {
          throw Object.assign(new Error("Add Version proof generation was cancelled"), {
            code: "ADD_VERSION_PREVIEW_REJECTED",
          });
        }
      };
      assertCurrent();
      setProofStep("generating");

      const { proof, publicSignals } = await zkWorkerCall(
        "generatePersonRelationProof",
        {
          person: personData,
          father: fatherData,
          mother: motherData,
          submitterAddress,
          selfSuiteId: personData.identitySuiteId ?? DEFAULT_IDENTITY_SUITE_ID,
          fatherSuiteId: fatherData ? fatherData.identitySuiteId ?? DEFAULT_IDENTITY_SUITE_ID : 0,
          motherSuiteId: motherData ? motherData.identitySuiteId ?? DEFAULT_IDENTITY_SUITE_ID : 0,
        },
        { timeoutMs: 240_000 },
      );

      assertCurrent();
      setProofStep("verifying");

      const { ok: isValid } = await zkWorkerCall(
        "verifyPersonRelationProof",
        { proof, publicSignals },
        { timeoutMs: 120_000 },
      );
      assertCurrent();
      if (!isValid) {
        throw new Error(
          t("addVersion.proofVerificationFailed", "Generated proof verification failed"),
        );
      }

      return {
        proof: formatGroth16ProofForContract(proof, {
          circuitId: PERSON_RELATION_PROOF_DESCRIPTOR.circuitId,
          proofEncodingId: PERSON_RELATION_PROOF_DESCRIPTOR.proofEncodingId,
        }),
        publicSignals: decodePersonRelationPublicSignals(publicSignals),
      };
    },
    [t],
  );

  return {
    proofStep,
    setProofStep,
    generatePersonCommitmentProof,
    reset,
  };
}
