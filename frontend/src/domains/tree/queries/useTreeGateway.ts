import { useMemo } from "react";
import { useConfig } from "../../config";
import { useWallet } from "../../wallet";
import { getScopedQueryClient } from "../../../shared/cache/queryClient";
import { createDeepFamilyReaderContract } from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";
import { createTreeReadGateway, type TreeReadGateway } from "../api/treeReadGateway";

export function useTreeGateway(): TreeReadGateway | null {
  const { address } = useWallet();
  const { rpcUrl, contractAddress, readerAddress, chainId } = useConfig();

  return useMemo(() => {
    if (!rpcUrl || !contractAddress || !readerAddress) return null;
    const provider = getReadonlyProvider(rpcUrl, chainId);
    const contract = createDeepFamilyReaderContract(readerAddress, provider);
    return createTreeReadGateway(
      contract,
      getScopedQueryClient({ rpcUrl, contractAddress, readerAddress, chainId }),
      address,
    );
  }, [rpcUrl, contractAddress, readerAddress, chainId, address]);
}
