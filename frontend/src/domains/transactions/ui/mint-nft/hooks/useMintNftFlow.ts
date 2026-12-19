import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useWallet } from "../../../../wallet";
import { useConfig } from "../../../../config";
import { createDeepFamilyContract } from "../../../../../shared/clients/contractFactory";
import { getFriendlyError, type FriendlyError } from "../../../../../shared/lib/errors";
import { useTxFlow, type TxFlowRunner } from "../../../hooks/useTxFlow";
import { mintBiographyTransaction } from "../../../services/mintBiographyTransaction";
import { archivePreviewRejectedError, type ArchiveTransactionPreview } from "../../../services/archiveTransaction";
import { executeMintFlow } from "../../../services/mintNftService";
import { getReadonlyProvider } from "../../../../../shared/clients/providerRegistry";
import type { ExecuteMintFlowResult, MintNftFlowArgs } from "../model/mintNftTypes";
import type { MintPublication } from "../model/mintProfile";

export type { ExecuteMintFlowResult, MintNftFlowArgs };

export type MintTransactionPreview = ArchiveTransactionPreview & {
  publication: MintPublication;
  history: number;
};

interface UseMintNftFlowOptions {
  confirmTransactionPreview?: (preview: MintTransactionPreview) => boolean | Promise<boolean>;
}

export function useMintNftFlow(options: UseMintNftFlowOptions = {}) {
  const { signer, address } = useWallet();
  const { contractAddress, readerAddress, rpcUrl, chainId } = useConfig();
  const { t } = useTranslation();
  const { confirmTransactionPreview } = options;

  const runner: TxFlowRunner<ExecuteMintFlowResult, [MintNftFlowArgs]> = useCallback(
    async (update, args) => {
      if (!signer || !address || !contractAddress) {
        throw new Error(t("wallet.notConnected", "Please connect your wallet"));
      }

      update("validating", t("mintNFT.checkingEndorsement", "Checking endorsement status..."));

      const contract = createDeepFamilyContract(contractAddress, signer);
      const readbackProvider = rpcUrl ? getReadonlyProvider(rpcUrl, chainId) : signer.provider;

      const mintPersonVersionNFT = async (
        proof: any,
        commitments: MintNftFlowArgs["commitments"],
        versionIndex: number,
        birthCutoff: number,
        profile: MintNftFlowArgs["profile"],
        avatar: string,
        storyPayload: string,
        expectedStoryPayloadHash: string,
      ) => {
        update("submitting", t("mintNFT.submittingMintTx", "Submitting mint transaction..."));
        return mintBiographyTransaction({
          contract,
          readerAddress,
          signer,
          readbackProvider,
          assertActive: () => {
            if (!update.isCurrent()) {
              throw archivePreviewRejectedError("Mint cancelled before wallet request");
            }
          },
          personHash: args.personHash,
          args: [
            proof,
            commitments,
            versionIndex,
            birthCutoff,
            profile,
            avatar,
            storyPayload,
            expectedStoryPayloadHash,
          ],
          // An abandoned run has nobody left to answer, and no custodian means
          // nobody can approve. Both are refusals — never a silent pass through
          // to the wallet, and never a decision left hanging.
          confirm: async (preview) => {
            if (!update.isCurrent()) return false;
            const approved = (await confirmTransactionPreview?.({
              ...preview,
              history: args.history,
              publication: { profile, avatar, story: args.story || "", storyTitle: args.storyTitle || "" },
            })) ?? false;
            return update.isCurrent() && approved;
          },
          // Past the point of no return: the transaction is away, so an
          // abandoned run must carry on to the receipt and the readback rather
          // than abort here and leave a mint nobody verified.
          onConfirmed: update.confirmed,
          onSubmitted: (transactionHash) => {
            update.submitted(transactionHash);
            args.onTransactionSubmitted?.(transactionHash);
            if (update.isCurrent()) {
              update("confirming", t("mintNFT.waitingConfirmation", "Waiting for confirmation..."));
            }
          },
        });
      };

      return await executeMintFlow({
        contract,
        // See useMintNftModalController: the wallet provider can answer from a
        // cached block right after the endorsement, so read it from the app's RPC.
        endorsementReader: rpcUrl
          ? createDeepFamilyContract(contractAddress, readbackProvider)
          : undefined,
        address,
        personHash: args.personHash,
        versionIndex: args.versionIndex,
        selfSuiteId: args.selfSuiteId,
        proofEnvelope: args.proofEnvelope,
        commitments: args.commitments,
        birthCutoff: args.birthCutoff,
        profile: args.profile,
        avatar: args.avatar,
        storyTitle: args.storyTitle,
        story: args.story,
        mintPersonVersionNFT,
      });
    },
    [
      address,
      chainId,
      confirmTransactionPreview,
      contractAddress,
      readerAddress,
      rpcUrl,
      signer,
      t,
    ],
  );

  return useTxFlow<ExecuteMintFlowResult, [MintNftFlowArgs], FriendlyError>(runner, {
    normalizeError: (error) => getFriendlyError(error, t),
    allowBackgroundCompletion: true,
  });
}
