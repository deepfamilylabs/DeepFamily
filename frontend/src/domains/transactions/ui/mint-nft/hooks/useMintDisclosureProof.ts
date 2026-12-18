import { useCallback, useEffect, useRef, useState } from "react";
import { keccak256, type Contract } from "ethers";
import {
  computeMintContextField,
  mintBirthCutoff,
  mintCommitments,
} from "@deepfamily/protocol-core";
import { encodeMintBiography } from "../../../services/mintNftService";
import { mintPublication } from "../model/mintProfile";
import { useTranslation } from "react-i18next";
import {
  computeMintDisclosureFields,
  formatGroth16ProofForContract,
  type PersonData,
} from "../../../../../shared/zk/zk";
import { MINT_DISCLOSURE_PROOF_DESCRIPTOR } from "../../../../../shared/zk/proofDescriptors";
import { decodeMintDisclosurePublicSignals } from "../../../../../shared/zk/publicSignalSpecs";
import { cryptoWorkerCall } from "../../../../../shared/workers/cryptoWorkerClient";
import { zkWorkerCall } from "../../../../../shared/workers/zkWorkerClient";
import { safeCanonicalizeFullName } from "../../../../../shared/identity/fullName";
import { ARCHIVE_PREVIEW_REJECTED } from "../../../../../shared/lib/errors";
import type { MintNFTFormValues, MintPersonInfo } from "../model/mintNftTypes";

interface GenerateDisclosureProofArgs {
  reader: Contract;
  versionIndex: number;
  address: string;
  personInfo: MintPersonInfo;
  formData: MintNFTFormValues;
  targetPersonHash: string;
  selfSuiteId: number;
  getPassphrase: () => string;
}

/** Where proof generation is, as a step the timeline can place. */
export type DisclosureProofStep = "" | "preparing" | "generating" | "verifying" | "verified";

export function useMintDisclosureProof() {
  const { t } = useTranslation();
  const [proofStep, setProofStep] = useState<DisclosureProofStep>("");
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

  const generateDisclosureProof = useCallback(
    async ({
      address,
      versionIndex,
      reader,
      personInfo,
      formData,
      targetPersonHash,
      selfSuiteId,
      getPassphrase,
    }: GenerateDisclosureProofArgs) => {
      const generation = ++generationRef.current;
      const assertCurrent = () => {
        if (!mountedRef.current || generationRef.current !== generation) {
          throw Object.assign(new Error("Mint proof generation was cancelled"), {
            code: ARCHIVE_PREVIEW_REJECTED,
          });
        }
      };
      assertCurrent();
      setProofStep("preparing");

      const normalizedFullName = safeCanonicalizeFullName(personInfo.fullName || "");
      if (!normalizedFullName) {
        throw new Error(t("mintNFT.fullNameRequired", "Full name is required to generate proof"));
      }

      const identity = await cryptoWorkerCall(
        "deriveIdentityMaterialV1",
        {
          identity: {
            fullName: normalizedFullName,
            isBirthBC: personInfo.isBirthBC,
            birthYear: personInfo.birthYear,
            birthMonth: personInfo.birthMonth,
            birthDay: personInfo.birthDay,
            gender: personInfo.gender,
          },
          rawPassphrase: getPassphrase(),
          identitySuiteId: selfSuiteId,
        },
        { timeoutMs: 240_000 },
      );
      assertCurrent();
      const canonicalFullName = identity.identity.fullName;
      const derivedSecretField = BigInt(identity.derivedSecretField);
      const identityCommitment = BigInt(identity.identityCommitment);
      const computedPersonHash = identity.personHash;
      const nameField = BigInt(identity.nameField);
      const suiteCommitment = BigInt(identity.suiteCommitment);
      const packedBirthGenderField = BigInt(identity.packedBirthGenderField);

      if (computedPersonHash.toLowerCase() !== targetPersonHash.toLowerCase()) {
        throw new Error(
          t(
            "mintNFT.personHashMismatch",
            "The identity details or passphrase do not match the selected record.",
          ),
        );
      }

      const personData: PersonData = {
        fullName: canonicalFullName,
        derivedSecretField,
        birthYear: personInfo.birthYear,
        birthMonth: personInfo.birthMonth,
        birthDay: personInfo.birthDay,
        isBirthBC: personInfo.isBirthBC,
        gender: personInfo.gender,
        identitySuiteId: selfSuiteId,
      };

      const publication = mintPublication({ ...personInfo, fullName: canonicalFullName }, formData);
      const { profile, avatar, storyTitle, story } = publication;
      const provider = reader.runner?.provider;
      if (!provider) throw new Error(t("wallet.notConnected", "Please connect your wallet"));
      const [network, contractAddress, block] = await Promise.all([
        provider.getNetwork(),
        reader.getAddress(),
        provider.getBlock("latest"),
      ]);
      assertCurrent();
      if (!block)
        throw new Error(t("mintNFT.contextUnavailable", "Could not read the current block."));
      const birthCutoff = mintBirthCutoff(block.timestamp);
      const mintContext = computeMintContextField({
        chainId: network.chainId,
        contractAddress,
        versionIndex,
        profile,
        avatar,
        storyPayloadHash: keccak256(encodeMintBiography(storyTitle, story)),
      });
      const disclosure = { disclosureMask: profile.disclosureMask, birthCutoff, mintContext };

      setProofStep("generating");
      const { proof: generatedProof, publicSignals } = await zkWorkerCall(
        "generateMintDisclosureProof",
        {
          person: personData,
          minterAddress: address,
          ...disclosure,
          selfSuiteId,
        },
        { timeoutMs: 240_000 },
      );

      assertCurrent();
      setProofStep("verifying");
      const { ok: isProofValid } = await zkWorkerCall(
        "verifyMintDisclosureProof",
        { proof: generatedProof, publicSignals },
        { timeoutMs: 120_000 },
      );
      assertCurrent();
      if (!isProofValid) {
        throw new Error(
          t("mintNFT.proofVerificationFailed", "Generated proof verification failed"),
        );
      }

      const proofEnvelope = formatGroth16ProofForContract(generatedProof, {
        circuitId: MINT_DISCLOSURE_PROOF_DESCRIPTOR.circuitId,
        proofEncodingId: MINT_DISCLOSURE_PROOF_DESCRIPTOR.proofEncodingId,
      });
      const publicSignalsStruct = decodeMintDisclosurePublicSignals(publicSignals);
      const fields = computeMintDisclosureFields(nameField, packedBirthGenderField, disclosure);
      if (
        publicSignalsStruct.identityCommitment !== identityCommitment ||
        publicSignalsStruct.minter !== BigInt(address)
      ) {
        throw new Error("Mint identity or minter mismatch");
      }
      if (
        publicSignalsStruct.packedDisclosureParams !== fields.packedDisclosureParams ||
        publicSignalsStruct.disclosedNameField !== fields.disclosedNameField ||
        publicSignalsStruct.packedDisclosedBirthGender !== fields.packedDisclosedBirthGender ||
        publicSignalsStruct.mintContextField !== fields.mintContextField
      ) {
        throw new Error("Mint disclosure mismatch");
      }
      if (publicSignalsStruct.suiteCommitment !== suiteCommitment) {
        throw new Error("Disclosure suite commitment mismatch");
      }

      setProofStep("verified");

      return {
        computedPersonHash,
        proofEnvelope,
        commitments: mintCommitments(publicSignalsStruct),
        ...publication,
        birthCutoff,
      };
    },
    [t],
  );

  return {
    proofStep,
    generateDisclosureProof,
    reset,
  };
}
