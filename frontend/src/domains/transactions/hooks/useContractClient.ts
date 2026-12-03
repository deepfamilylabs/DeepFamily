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
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";

export function useContractClient() {
  const { signer, provider } = useWallet();
  const { rpcUrl, chainId, contractAddress, readerAddress } = useConfig();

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

  const getVersionDetails = useMemo(() => {
    if (!readContract) return null;
    return async (personHash: string, versionIndex: number) => {
      return await readContract.getVersionDetails(personHash, versionIndex);
    };
  }, [readContract]);

  const getNFTDetails = useMemo(() => {
    if (!readContract) return null;
    return async (tokenId: number) => {
      return await readContract.getNFTDetails(tokenId);
    };
  }, [readContract]);

  const getVersionIdentitySuite = useMemo(() => {
    if (!readDeepFamilyContract || !readonlyProvider) return null;
    return async (personHash: string, versionIndex: number) => {
      const indexAddress = await readDeepFamilyContract.lineageIndex();
      const index = createLineageIndexContract(indexAddress, readonlyProvider);
      const parents = await index.versionParents(personHash, versionIndex);
      return assertIdentitySuiteSupported(Number(parents.identitySuiteId));
    };
  }, [readDeepFamilyContract, readonlyProvider]);

  return {
    contract,
    readContract,
    readDeepFamilyContract,
    isContractReady,
    getVersionDetails,
    getNFTDetails,
    getVersionIdentitySuite,
  };
}
