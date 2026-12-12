import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { getTransactionErrorContext } from "@deepfamily/chain-client";
import { useConfig } from "../../../../config";
import { useWallet } from "../../../../wallet";
import { createDeepFamilyContract } from "../../../../../shared/clients/contractFactory";
import type { ContractReceipt } from "../../../../../shared/clients/transactionTypes";
import { captureWalletDraft } from "../../../../../shared/clients/walletDraft";
import { getFriendlyError, type FriendlyError } from "../../../../../shared/lib/errors";
import { useTxFlow } from "../../../hooks/useTxFlow";
import { trackedTransactionHash } from "../../../model/txStatus";
import { useTransactionCenterEntry } from "../../shared/useTransactionCenterEntry";

export function useCancelEndorsement(
  personHash: string,
  versionIndex: number,
  endorsedTokenId: string,
  onCancelled: (receipt: ContractReceipt) => void,
) {
  const { t } = useTranslation();
  const { signer, address } = useWallet();
  const { chainId, contractAddress } = useConfig();
  const currentScope = useRef({ signer, address, chainId, contractAddress });
  currentScope.current = { signer, address, chainId, contractAddress };
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const flow = useTxFlow<ContractReceipt, [], FriendlyError>(
    async (update) => {
      if (!signer || !address || !contractAddress) throw new Error(t("wallet.notConnected"));
      const contract = createDeepFamilyContract(contractAddress, signer);
      const draft = captureWalletDraft({
        signer,
        account: address,
        chainId,
        isCurrent: () => {
          const current = currentScope.current;
          return update.isCurrent() && current.signer === signer && current.address === address &&
            current.chainId === chainId && current.contractAddress === contractAddress;
        },
      });
      await draft.assertWallet();
      const expectedTokenId = BigInt(endorsedTokenId);
      const target = [personHash, versionIndex, expectedTokenId] as const;
      const active = await contract.endorsementOf(personHash, address);
      if (BigInt(active.versionIndex) !== BigInt(versionIndex) || BigInt(active.tokenId) !== expectedTokenId) {
        throw new Error(
          t(
            "endorse.cancelTargetChanged",
            "The current endorsement changed. Reopen this dialog to refresh it.",
          ),
        );
      }
      update("submitting");
      const { receipt } = await draft.submit<ContractReceipt>({
        provider: signer.provider,
        send: () => contract.cancelEndorsement(...target),
        expected: {
          to: contractAddress,
          data: contract.interface.encodeFunctionData("cancelEndorsement", target),
          value: 0n,
        },
        onSubmitted: (hash) => {
          update.submitted(hash);
          if (update.isCurrent()) update("confirming");
        },
        onConfirmed: update.confirmed,
      });
      return receipt;
    },
    { normalizeError: (error) => getFriendlyError(error, t), allowBackgroundCompletion: true },
  );

  const busy =
    flow.status === "validating" || flow.status === "submitting" || flow.status === "confirming";
  const { captureSettlement } = useTransactionCenterEntry({
    kind: "endorse",
    label: t("endorse.cancelOnChain", "Cancel endorsement"),
    phase: busy ? "busy" : flow.status === "success" ? "done" : flow.error ? "failed" : "form",
    transactionHash: trackedTransactionHash(flow.tracking),
    error: flow.error,
  });

  const cancel = async () => {
    const settle = captureSettlement({ newEntry: true });
    try {
      const receipt = await flow.runOrThrow();
      settle({ phase: "done", transactionHash: receipt.hash ?? receipt.transactionHash });
      const current = currentScope.current;
      if (
        active.current &&
        current.address === address &&
        current.chainId === chainId &&
        current.contractAddress === contractAddress
      )
        onCancelled(receipt);
    } catch (error) {
      settle({
        phase: "failed",
        transactionHash: getTransactionErrorContext(error).transactionHash,
        error: getFriendlyError(error, t),
      });
    }
  };

  return { busy, canCancel: Boolean(signer), cancel, error: flow.error };
}
