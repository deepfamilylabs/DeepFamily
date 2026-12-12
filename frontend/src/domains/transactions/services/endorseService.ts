import type { ContractReceipt } from "../../../shared/clients/transactionTypes";
import { ethers } from "ethers";
import { assertChainWalletScope } from "@deepfamily/chain-client";
import {
  createDeepFamilyInterface,
  createDeepTokenContract,
} from "../../../shared/clients/contractFactory";
import { ensureAllowance, type AllowanceTransactionResponse } from "../api/erc20Gateway";
import { estimateGasLimit, parseReceiptEvents } from "../api/txGateway";

export type EndorseServiceStage = "checking" | "approving" | "submitting";

export type EndorseReceiptEvent = {
  personHash: string;
  endorser: string;
  versionIndex: number;
  tokenId: string;
  recipient?: string;
  recipientShare?: string;
  protocolRecipient?: string;
  protocolShare?: string;
  endorsementFee: string;
  timestamp: number;
};

/** The fee the chain will actually charge, read as late as possible. */
export type EndorseFeeQuote = {
  fee: bigint;
  feeFormatted: string;
  decimals: number;
  symbol: string;
};

export type EndorseVersionFn = (
  personHash: string,
  versionIndex: number,
  tokenId: bigint,
  expectedFee: bigint,
  overrides: { gasLimit: bigint },
) => Promise<ContractReceipt>;

export type ExecuteEndorseFlowParams = {
  contract: ethers.Contract;
  signer: ethers.Signer;
  chainId: number;
  address: string;
  personHash: string;
  versionIndex: number;
  tokenId?: bigint;
  endorseVersion: EndorseVersionFn;
  deepTokenAddress?: string;
  /** The fee the user was shown. A drift from the chain aborts before spending. */
  quotedFee: bigint;
  onStageChange?: (stage: EndorseServiceStage) => void;
  onFeeQuoteChange?: (quote: EndorseFeeQuote) => void;
  assertActive?: () => void;
  onSubmitted?: (transactionHash: string) => void;
  onApprovalConfirmed?: (transactionHash: string, receipt: ContractReceipt) => void;
};

export type ExecuteEndorseFlowResult =
  | {
      alreadyEndorsed: true;
      endorsedTokenId: string;
    }
  | {
      alreadyEndorsed: false;
      receipt: ContractReceipt;
      transactionHash: string;
      blockNumber: number;
      approvalTxHash?: string;
      deepTokenAddress: string;
      fee: bigint;
      feeFormatted: string;
      balanceBefore: bigint;
      balanceFormatted: string;
      decimals: number;
      symbol: string;
      event: EndorseReceiptEvent | null;
    };

type TokenAllowanceContract = {
  allowance: (owner: string, spender: string) => Promise<bigint>;
  approve: (
    spender: string,
    amount: bigint,
  ) => Promise<AllowanceTransactionResponse>;
  recentReward: () => Promise<bigint>;
  balanceOf: (owner: string) => Promise<bigint>;
  decimals: () => Promise<bigint | number>;
  symbol: () => Promise<string>;
};

function attachErrorCode(error: unknown, code: string): Error {
  const normalized =
    error instanceof Error ? error : new Error(typeof error === "string" ? error : String(error));
  (normalized as any).code = (normalized as any).code ?? code;
  return normalized;
}

export async function executeEndorseFlow({
  contract,
  signer,
  chainId,
  address,
  personHash,
  versionIndex,
  tokenId = 0n,
  endorseVersion,
  deepTokenAddress,
  quotedFee,
  onStageChange,
  onFeeQuoteChange,
  assertActive,
  onSubmitted,
  onApprovalConfirmed,
}: ExecuteEndorseFlowParams): Promise<ExecuteEndorseFlowResult> {
  if (typeof quotedFee !== "bigint" || quotedFee < 0n) {
    throw attachErrorCode(
      new Error("Missing or invalid endorsement fee quote"),
      "ENDORSEMENT_FEE_UNAVAILABLE",
    );
  }
  const assertWalletScope = () => assertChainWalletScope({ signer, chainId, account: address, assertActive });
  await assertWalletScope();
  const active = await contract.endorsementOf(personHash, address);
  assertActive?.();
  if (Number(active.versionIndex) === versionIndex) {
    return { alreadyEndorsed: true, endorsedTokenId: active.tokenId.toString() };
  }

  onStageChange?.("checking");

  const tokenAddress = deepTokenAddress || (await contract.DEEP_FAMILY_TOKEN_CONTRACT());
  const tokenContract = createDeepTokenContract(
    tokenAddress,
    signer,
  ) as unknown as TokenAllowanceContract;
  const spender = await contract.getAddress();

  const fee: bigint = await tokenContract.recentReward();

  let decimals = 18;
  try {
    decimals = Number(await tokenContract.decimals());
  } catch {
    decimals = 18;
  }

  let symbol = "DEEP";
  try {
    const nextSymbol = await tokenContract.symbol();
    if (nextSymbol) symbol = nextSymbol;
  } catch {
    symbol = "DEEP";
  }

  // recentReward moves every time anyone mines a version, so the fee quoted
  // when the dialog opened can be stale by the time the user presses the
  // button. Publish what the chain says now, then make a drift the user's
  // decision instead of silently approving and spending the new amount.
  const feeFormatted = ethers.formatUnits(fee, decimals);
  assertActive?.();
  onFeeQuoteChange?.({ fee, feeFormatted, decimals, symbol });
  if (fee !== quotedFee) {
    throw attachErrorCode(
      new Error(
        `Endorsement fee changed from ${ethers.formatUnits(quotedFee, decimals)} to ${feeFormatted} ${symbol}`,
      ),
      "ENDORSEMENT_FEE_CHANGED",
    );
  }

  const balanceBefore: bigint = await tokenContract.balanceOf(address);
  if (balanceBefore < fee) {
    throw attachErrorCode(
      new Error(
        `Insufficient DEEP token balance: have ${ethers.formatUnits(balanceBefore, decimals)}, need ${ethers.formatUnits(fee, decimals)}`,
      ),
      "INSUFFICIENT_DEEP_BALANCE",
    );
  }

  let approvalTxHash: string | undefined;
  if (fee > 0n) {
    onStageChange?.("approving");
    if (!signer.provider) throw new Error("The signer is missing its transaction provider");
    const approval = await ensureAllowance({
      tokenContract,
      provider: signer.provider,
      owner: address,
      spender,
      required: fee,
      assertActive,
      beforeSend: assertWalletScope,
      onSubmitted,
      onConfirmed: onApprovalConfirmed,
    });
    approvalTxHash = approval.approvalTxHash;
  }

  onStageChange?.("submitting");
  const gasLimit = await estimateGasLimit(() =>
    contract.endorseVersion.estimateGas(personHash, versionIndex, tokenId, quotedFee),
  );

  await assertWalletScope();
  const receipt = await endorseVersion(
    personHash,
    versionIndex,
    tokenId,
    quotedFee,
    { gasLimit },
  );

  const contractAddress = spender;
  const eventInterface = createDeepFamilyInterface();
  const endorsementEvent = parseReceiptEvents(receipt, eventInterface, contractAddress).find(
    (event) =>
      event.name === "PersonVersionEndorsed" &&
      event.args.personHash.toLowerCase() === personHash.toLowerCase() &&
      event.args.endorser.toLowerCase() === address.toLowerCase() &&
      BigInt(event.args.versionIndex) === BigInt(versionIndex) &&
      BigInt(event.args.tokenId) === tokenId,
  );

  const paidFee = endorsementEvent ? BigInt(endorsementEvent.args.endorsementFee) : fee;

  return {
    alreadyEndorsed: false,
    receipt,
    transactionHash: receipt?.hash || receipt?.transactionHash || "",
    blockNumber: Number(receipt?.blockNumber || 0),
    approvalTxHash,
    deepTokenAddress: tokenAddress,
    fee: paidFee,
    feeFormatted: ethers.formatUnits(paidFee, decimals),
    balanceBefore,
    balanceFormatted: ethers.formatUnits(balanceBefore, decimals),
    decimals,
    symbol,
    event: endorsementEvent
      ? {
          personHash: endorsementEvent.args.personHash,
          endorser: endorsementEvent.args.endorser,
          versionIndex: Number(endorsementEvent.args.versionIndex),
          tokenId: String(endorsementEvent.args.tokenId),
          recipient: endorsementEvent.args.recipient,
          recipientShare: endorsementEvent.args.recipientShare?.toString(),
          protocolRecipient: endorsementEvent.args.protocolRecipient,
          protocolShare: endorsementEvent.args.protocolShare?.toString(),
          endorsementFee: endorsementEvent.args.endorsementFee?.toString() || fee.toString(),
          timestamp: Number(endorsementEvent.args.timestamp || 0),
        }
      : null,
  };
}
