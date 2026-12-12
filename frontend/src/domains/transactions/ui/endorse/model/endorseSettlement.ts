import { getTransactionErrorContext } from "@deepfamily/chain-client";
import type { TFunction } from "i18next";
import { getFriendlyError } from "../../../../../shared/lib/errors";
import type { TransactionSettlement } from "../../shared/useTransactionCenterEntry";
import type { ExecuteEndorseFlowResult } from "./endorseTypes";

/** Keep the original transaction entry up to date even after the form closes or is reused. */
export async function settleEndorsement(
  run: Promise<ExecuteEndorseFlowResult>,
  settle: (outcome: TransactionSettlement) => void,
  t: TFunction,
) {
  let result: ExecuteEndorseFlowResult;
  try {
    result = await run;
  } catch (error) {
    settle({
      phase: "failed",
      transactionHash: getTransactionErrorContext(error).transactionHash,
      error: getFriendlyError(error, t),
    });
    return;
  }
  settle({
    phase: "done",
    transactionHash: result.alreadyEndorsed ? undefined : result.transactionHash,
  });
}
