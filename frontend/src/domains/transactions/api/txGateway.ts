import type { ContractReceipt, ContractReceiptLog } from "../../../shared/clients/transactionTypes";
import { ethers } from "ethers";
import { runChainRead } from "@deepfamily/chain-client";

export type ParsedReceiptEvent = { name: string; args: ethers.Result; log: ContractReceiptLog };

export async function estimateGasLimit(estimate: () => Promise<bigint>): Promise<bigint> {
  const gas = await runChainRead({ read: estimate, operation: "estimate" });
  if (typeof gas !== "bigint" || gas <= 0n) throw new Error("Invalid gas estimate");
  return (gas * 120n + 99n) / 100n;
}

export function parseReceiptEvents(
  receipt: ContractReceipt | null | undefined,
  eventInterface: ethers.Interface,
  contractAddress?: string | null,
): ParsedReceiptEvent[] {
  const normalizedContractAddress = contractAddress?.toLowerCase();
  const logs = Array.isArray(receipt?.logs) ? receipt.logs : [];
  const parsed: ParsedReceiptEvent[] = [];

  for (const log of logs) {
    if (!log || !Array.isArray(log.topics)) continue;
    if (
      normalizedContractAddress &&
      log.address &&
      String(log.address).toLowerCase() !== normalizedContractAddress
    ) {
      continue;
    }
    if (log.fragment?.name && log.args) {
      parsed.push({ name: log.fragment.name, args: log.args, log });
      continue;
    }
    try {
      if (typeof log.data !== "string" || !log.topics) continue;
      const result = eventInterface.parseLog({ data: log.data, topics: log.topics });
      if (result) {
        parsed.push({ name: result.name, args: result.args, log });
      }
    } catch {
      // ignore logs that are not part of the target ABI
    }
  }

  return parsed;
}
