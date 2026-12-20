import { useCallback, useMemo, useRef, useState } from "react";
import { useConfig } from "../../config";
import { useWallet } from "../../wallet";
import { makeNodeId, type NodeId } from "../../../shared/model";
import {
  createDeepFamilyContract,
  createDeepFamilyInterface,
  createDeepFamilyReaderContract,
} from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";
import { createPersonReadGateway } from "../../../shared/clients/personReadGateway";
import { getScopedQueryClient } from "../../../shared/cache/queryClient";
import { createTreeReadGateway, createTreeSnapshotReader } from "../api/treeReadGateway";
import { buildTreeStorageNamespace } from "./treeStorageScope";

export function useTreeRuntime() {
  const { address } = useWallet();
  const {
    rpcUrl, contractAddress, readerAddress, rootHash, rootVersionIndex, chainId,
    moduleResolutionError, retryModuleResolution,
  } = useConfig();
  const [refreshTick, setRefreshTick] = useState(1);
  const refresh = useCallback(() => {
    if (moduleResolutionError) retryModuleResolution();
    setRefreshTick((tick) => tick + 1);
  }, [moduleResolutionError, retryModuleResolution]);

  const provider = useMemo(() => {
    if (!rpcUrl) return null;
    try {
      return getReadonlyProvider(rpcUrl, chainId);
    } catch {
      return null;
    }
  }, [rpcUrl, chainId]);

  const contract = useMemo(() => {
    // A configured address is usable only after its module bindings and batch API pass.
    if (!provider || !contractAddress || !readerAddress) return null;
    try {
      return createDeepFamilyReaderContract(readerAddress, provider);
    } catch {
      return null;
    }
  }, [provider, contractAddress, readerAddress]);

  const nftContract = useMemo(() => {
    if (!provider || !contractAddress) return null;
    try {
      return createDeepFamilyContract(contractAddress, provider);
    } catch {
      return null;
    }
  }, [provider, contractAddress]);

  const scopedQueryCache = useMemo(
    () => getScopedQueryClient({ rpcUrl, contractAddress, readerAddress, chainId }),
    [rpcUrl, contractAddress, readerAddress, chainId],
  );
  // Bind every runtime to its own cache. Old async work must keep the old scope,
  // while a new contract must never capture the previous render's cache.
  const queryCacheRef = useMemo(() => ({ current: scopedQueryCache }), [scopedQueryCache]);

  const eventInterfaceRef = useRef(createDeepFamilyInterface());
  const api = useMemo(
    () =>
      contract
        ? {
            withTreeSnapshot: createTreeSnapshotReader(contract, scopedQueryCache, address),
            ...createTreeReadGateway(contract, scopedQueryCache, address),
            ...createPersonReadGateway(contract, scopedQueryCache, address),
          }
        : null,
    [contract, scopedQueryCache, address],
  );

  const storageNS = useMemo(
    () =>
      buildTreeStorageNamespace({
        chainId,
        rpcUrl,
        contractAddress,
        readerAddress,
        viewer: address,
      }),
    [contractAddress, readerAddress, rpcUrl, chainId, address],
  );

  const edgesUnionKey = useMemo(() => `${storageNS}::edges.union.v1`, [storageNS]);
  const edgesStrictKey = useMemo(() => `${storageNS}::edges.strict.v1`, [storageNS]);

  const rootId = useMemo<NodeId | null>(() => {
    const isValidHash = typeof rootHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(rootHash);
    const version = Number(rootVersionIndex);
    const isValidVersion = Number.isFinite(version) && version >= 1;
    if (!isValidHash || !isValidVersion) return null;
    return makeNodeId(rootHash, version);
  }, [rootHash, rootVersionIndex]);

  return {
    viewer: address,
    readerUnavailable: Boolean(moduleResolutionError),
    rpcUrl,
    contractAddress,
    rootHash,
    rootVersionIndex,
    chainId,
    refreshTick,
    refresh,
    provider,
    contract,
    nftContract,
    queryCacheRef,
    eventInterfaceRef,
    api,
    storageNS,
    edgesUnionKey,
    edgesStrictKey,
    rootId,
  };
}
