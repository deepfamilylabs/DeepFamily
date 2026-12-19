import { useMemo } from "react";
import { useConfig } from "../../config";
import { useWallet } from "../../wallet";
import {
  createDeepFamilyContract,
  createDeepFamilyReaderContract,
} from "../../../shared/clients/contractFactory";
import { getReadonlyProvider } from "../../../shared/clients/providerRegistry";
import { getScopedQueryClient } from "../../../shared/cache/queryClient";
import {
  createAccountReadGateway,
  type AccountReadGateway,
} from "../../../shared/clients/accountReadGateway";

/** The main contract supplies creation logs. Reader supplies all paginated records. */
export function useAccountGateway(): AccountReadGateway | null {
  const { address } = useWallet();
  const { rpcUrl, contractAddress, readerAddress, chainId } = useConfig();

  return useMemo(() => {
    if (!rpcUrl || !contractAddress || !readerAddress) return null;
    const provider = getReadonlyProvider(rpcUrl, chainId);
    const contract = createDeepFamilyContract(contractAddress, provider);
    const reader = createDeepFamilyReaderContract(readerAddress, provider);
    return createAccountReadGateway(
      contract,
      reader,
      getScopedQueryClient({ rpcUrl, contractAddress, readerAddress, chainId }),
      address,
    );
  }, [rpcUrl, contractAddress, readerAddress, chainId, address]);
}
