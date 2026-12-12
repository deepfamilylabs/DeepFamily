import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TransactionReceipt } from "ethers";
import { withConfirmedTransaction } from "@deepfamily/chain-client";
import { useConfig } from "../../config";
import { useWallet } from "../../wallet";
import { createDeepFamilyContract } from "../../../shared/clients/contractFactory";
import { captureWalletDraft } from "../../../shared/clients/walletDraft";
import { getFriendlyErrorMessage } from "../../../shared/lib/errors";
import type { PinChange } from "../../../shared/model";

export function usePinnedToken(
  personHash: string,
  versionIndex: number,
  onConfirmed?: (change: PinChange) => Promise<void>,
) {
  const { t } = useTranslation();
  const { signer, address, chainId: walletChainId } = useWallet();
  const { chainId, rpcUrl, contractAddress, readerAddress } = useConfig();
  const scope = useMemo(
    () => ({ signer, address, walletChainId, chainId, rpcUrl, contractAddress, readerAddress, personHash, versionIndex }),
    [signer, address, walletChainId, chainId, rpcUrl, contractAddress, readerAddress, personHash, versionIndex],
  );
  const active = useRef<typeof scope | null>(null);
  const pending = useRef<typeof scope | null>(null);
  const [state, setState] = useState<{ scope: typeof scope; busy: boolean; error?: string }>();
  useLayoutEffect(() => {
    active.current = scope;
    return () => { active.current = null; };
  }, [scope]);

  const connected = Boolean(signer && address);
  const correctChain = walletChainId === chainId;
  const setPin = async (pinnedTokenId: string) => {
    if (!signer || !address || !contractAddress || !correctChain || !onConfirmed ||
      active.current !== scope || pending.current === scope) return;
    pending.current = scope;
    setState({ scope, busy: true });
    try {
      const draft = captureWalletDraft({ signer, account: address, chainId, isCurrent: () => active.current === scope });
      const contract = createDeepFamilyContract(contractAddress, signer);
      const args = [personHash, versionIndex, BigInt(pinnedTokenId)] as const;
      const { receipt, transactionHash } = await draft.submit<TransactionReceipt>({
        provider: signer.provider,
        send: () => contract.setPinnedTokenId(...args),
        expected: {
          to: contractAddress,
          data: contract.interface.encodeFunctionData("setPinnedTokenId", args),
          value: 0n,
        },
      });
      const confirmed = receipt.logs.some((log) => {
        if (log.address.toLowerCase() !== contractAddress.toLowerCase()) return false;
        const event = contract.interface.parseLog(log);
        return event?.name === "PinnedTokenChanged" &&
          event.args.personHash.toLowerCase() === personHash.toLowerCase() &&
          event.args.versionIndex === BigInt(versionIndex) &&
          event.args.account.toLowerCase() === address.toLowerCase() &&
          event.args.tokenId === args[2];
      });
      if (!confirmed) {
        throw withConfirmedTransaction(new Error(t("familyTree.nodeDetail.pinUnverified")), transactionHash, "mismatch");
      }
      // The dialog can close while the wallet waits for confirmation.
      await onConfirmed({ personHash, versionIndex, account: address, pinnedTokenId });
      if (active.current === scope) setState({ scope, busy: false });
    } catch (error) {
      if (active.current === scope) {
        setState({ scope, busy: false, error: getFriendlyErrorMessage(error, t, t("familyTree.nodeDetail.pinFailed")) });
      }
    } finally {
      if (pending.current === scope) pending.current = null;
    }
  };
  const current = state?.scope === scope ? state : null;
  return { connected, correctChain, busy: current?.busy ?? false, error: current?.error, setPin };
}
