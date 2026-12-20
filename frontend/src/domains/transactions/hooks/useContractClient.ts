/**
 * Minimal hook for accessing read-only and signer-backed contract instances.
 *
 * Write operations should go through feature-local transaction hooks and
 * transaction services.
 */
import { assertIdentitySuiteSupported } from "@deepfamily/protocol-core";
import { useMemo } from "react";
import { useConfig } from "../../config";
import { useWallet } from "../../wallet";
import {
  createDeepFamilyContract,
  createDeepFamilyReaderContract,
  createLineageIndexContract,
} from "../../../shared/clients/contractFactory";
import { buildQueryCacheScope, getScopedQueryClient } from "../../../shared/cache/queryClient";
import { createSnapshotReader } from "../../../shared/clients/readSnapshot";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";

export function useContractClient() {
  const { signer, provider, address } = useWallet();
  const { rpcUrl, chainId, contractAddress, readerAddress } = useConfig();

  // This identity is stable while the Reader resolves the Family address.
  const readSource = buildQueryCacheScope({ rpcUrl, chainId, readerAddress });
  const readonlyProvider = useMemo(() => {
    if (!rpcUrl) return null;
    return getReadonlyProvider(rpcUrl, chainId);
  }, [rpcUrl, chainId]);

  /** Signer-backed contract (for writes and user-context reads). */
  const contract = useMemo(() => {
    if (!contractAddress) return null;
    const runner = signer ?? provider;
    if (!runner) return null;
    return createDeepFamilyContract(contractAddress, runner);
  }, [contractAddress, signer, provider]);

  /** Read-only contract backed by a dedicated provider (no wallet dependency). */
  const readContract = useMemo(() => {
    if (!readerAddress || !readonlyProvider) return null;
    return createDeepFamilyReaderContract(readerAddress, readonlyProvider);
  }, [readerAddress, readonlyProvider]);

  /**
   * DeepFamily on the dedicated provider, for state that must be current right
   * after a wallet transaction: the wallet provider can keep answering calls
   * from a cached block for a while after the transaction confirmed.
   */
  const readDeepFamilyContract = useMemo(() => {
    if (!contractAddress || !readonlyProvider) return null;
    return createDeepFamilyContract(contractAddress, readonlyProvider);
  }, [contractAddress, readonlyProvider]);

  const isContractReady = !!contract && !!signer;

  // Resolve each modal's target and the wallet's endorsement at one canonical block.
  const targets = useMemo(() => {
    if (!readContract || !readDeepFamilyContract || !readonlyProvider) return null;
    const snapshots = createSnapshotReader(
      readContract,
      getScopedQueryClient({ rpcUrl, chainId, contractAddress, readerAddress }),
      address,
    );
    const family = readDeepFamilyContract;
    return {
      getEndorseTarget: (hash: string, index: number) =>
        snapshots.run(({ call, callContract, viewer }) =>
          Promise.all([
            call("getVersionDetails", hash, index, viewer),
            address ? callContract(family, "endorsementOf", hash, address) : null,
          ]),
        ),
      getMintTarget: (hash: string, index: number) =>
        snapshots.run(async ({ callContract }) => {
          if (!address) throw new Error("Wallet unavailable");
          const [indexAddress, endorsement] = await Promise.all([
            callContract(family, "lineageIndex"),
            callContract(family, "endorsementOf", hash, address),
          ]);
          const lineage = createLineageIndexContract(indexAddress, readonlyProvider);
          const parents = await callContract(lineage, "versionParents", hash, index);
          return [
            assertIdentitySuiteSupported(Number(parents.identitySuiteId)),
            endorsement,
          ] as const;
        }),
    };
  }, [
    readContract,
    readDeepFamilyContract,
    readonlyProvider,
    rpcUrl,
    chainId,
    contractAddress,
    readerAddress,
    address,
  ]);

  return {
    contract,
    readContract,
    readDeepFamilyContract,
    readSource,
    isContractReady,
    getEndorseTarget: targets?.getEndorseTarget,
    getMintTarget: targets?.getMintTarget,
  };
}
