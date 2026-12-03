import { describe, expect, it, vi, beforeEach } from "vitest";
import { executeEndorseFlow } from "./endorseService";
import { createDeepFamilyInterface } from "../../../shared/clients/contractFactory";

const { createDeepTokenContractMock } = vi.hoisted(() => ({
  createDeepTokenContractMock: vi.fn(),
}));

vi.mock("../../../shared/clients/contractFactory", async () => {
  const actual = await vi.importActual<typeof import("../../../shared/clients/contractFactory")>(
    "../../../shared/clients/contractFactory",
  );
  return {
    ...actual,
    createDeepTokenContract: createDeepTokenContractMock,
  };
});

const scopeSigner = (account: string) => ({
  getAddress: async () => account,
  provider: { getBlockNumber: async () => 12, getNetwork: async () => ({ chainId: 31337n }) },
}) as any;

describe("endorseService executeEndorseFlow", () => {
  beforeEach(() => {
    createDeepTokenContractMock.mockReset();
  });

  it("short-circuits when the version was already endorsed", async () => {
    const contract = {
      endorsedVersionIndex: vi.fn(async () => 3),
      DEEP_FAMILY_TOKEN_CONTRACT: vi.fn(),
    } as any;

    const result = await executeEndorseFlow({
      contract,
      signer: scopeSigner("0x00000000000000000000000000000000000000aa"),
      chainId: 31337,
      address: "0x00000000000000000000000000000000000000aa",
      personHash: "0x00000000000000000000000000000000000000000000000000000000000000bb",
      versionIndex: 3,
      endorseVersion: vi.fn(),
    });

    expect(result).toEqual({ alreadyEndorsed: true });
    expect(contract.DEEP_FAMILY_TOKEN_CONTRACT).not.toHaveBeenCalled();
  });

  it("ensures allowance, submits endorsement, and parses the receipt event", async () => {
    const tokenContract = {
      recentReward: vi.fn(async () => 10n),
      balanceOf: vi.fn(async () => 100n),
      allowance: vi.fn(async () => 0n),
      approve: vi.fn(async () => ({ replaceableTransaction() { return this; },
        hash: "0xapprove",
        wait: vi.fn(async () => ({ status: 1, hash: "0xapprove" })),
      })),
      decimals: vi.fn(async () => 18),
      symbol: vi.fn(async () => "DEEP"),
    };
    createDeepTokenContractMock.mockReturnValue(tokenContract);

    const endorseMethod = Object.assign(vi.fn(), {
      estimateGas: vi.fn(async () => 100n),
      staticCall: vi.fn(async () => undefined),
    });
    const contractAddress = "0x0000000000000000000000000000000000000abc";
    const contract = {
      endorsedVersionIndex: vi.fn(async () => 0),
      DEEP_FAMILY_TOKEN_CONTRACT: vi.fn(async () => "0x0000000000000000000000000000000000000def"),
      getAddress: vi.fn(async () => contractAddress),
      endorseVersionAtFee: endorseMethod,
      runner: {
        provider: { getBlockNumber: async () => 12,
          getNetwork: vi.fn(async () => ({ chainId: 31337n })),
        },
      },
    } as any;

    const eventInterface = createDeepFamilyInterface();
    const endorseEvent = eventInterface.getEvent("PersonVersionEndorsed");
    if (!endorseEvent) {
      throw new Error("PersonVersionEndorsed event ABI missing");
    }
    const encodedLog = eventInterface.encodeEventLog(endorseEvent, [
      "0x00000000000000000000000000000000000000000000000000000000000000aa",
      "0x00000000000000000000000000000000000000bb",
      2n,
      17n,
      "0x00000000000000000000000000000000000000cc",
      4n,
      "0x00000000000000000000000000000000000000dd",
      1n,
      5n,
      123n,
    ]);

    const endorseVersion = vi.fn(async () => ({
      hash: "0xtxhash",
      blockNumber: 55,
      logs: [
        {
          address: contractAddress,
          topics: [encodedLog.topics[0], "0x" + "00".repeat(32), ...encodedLog.topics.slice(2)],
          data: encodedLog.data,
        },
        {
          address: contractAddress,
          topics: encodedLog.topics,
          data: encodedLog.data,
        },
      ],
    }));
    const onApprovalConfirmed = vi.fn();

    const result = await executeEndorseFlow({
      contract,
      signer: scopeSigner("0x00000000000000000000000000000000000000bb"),
      chainId: 31337,
      address: "0x00000000000000000000000000000000000000bb",
      personHash: "0x00000000000000000000000000000000000000000000000000000000000000aa",
      versionIndex: 2,
      tokenId: 17n,
      endorseVersion,
      onApprovalConfirmed,
    });

    expect(result.alreadyEndorsed).toBe(false);
    if (result.alreadyEndorsed) {
      throw new Error("Expected a mined endorsement result");
    }
    expect(tokenContract.approve).toHaveBeenCalledWith(contractAddress, 10n);
    expect(endorseVersion).toHaveBeenCalledWith(
      "0x00000000000000000000000000000000000000000000000000000000000000aa",
      2,
      17n,
      10n,
      { gasLimit: 120n },
    );
    expect(result.approvalTxHash).toBe("0xapprove");
    expect(onApprovalConfirmed).toHaveBeenCalledWith("0xapprove", {status: 1, hash: "0xapprove"});
    expect(result.fee).toBe(5n);
    expect(result.feeFormatted).toBe("0.000000000000000005");
    expect(result.event?.endorsementFee).toBe("5");
    expect(result.event?.tokenId).toBe("17");
    expect(result.event?.personHash).toBe("0x" + "00".repeat(31) + "aa");
    expect(result.event?.recipient).toBe("0x00000000000000000000000000000000000000cc");
    expect(result.transactionHash).toBe("0xtxhash");
  });

  it("publishes the fee it actually read and proceeds when it matches the quote", async () => {
    const tokenContract = {
      recentReward: vi.fn(async () => 10n),
      balanceOf: vi.fn(async () => 100n),
      allowance: vi.fn(async () => 50n),
      approve: vi.fn(),
      decimals: vi.fn(async () => 18),
      symbol: vi.fn(async () => "DEEP"),
    };
    createDeepTokenContractMock.mockReturnValue(tokenContract);

    const contract = {
      endorsedVersionIndex: vi.fn(async () => 0),
      DEEP_FAMILY_TOKEN_CONTRACT: vi.fn(async () => "0x0000000000000000000000000000000000000def"),
      getAddress: vi.fn(async () => "0x0000000000000000000000000000000000000abc"),
      endorseVersionAtFee: Object.assign(vi.fn(), { estimateGas: vi.fn(async () => 100n) }),
    } as any;

    const onFeeQuoteChange = vi.fn();
    const endorseVersion = vi.fn(async () => ({ hash: "0xtxhash", blockNumber: 5, logs: [] }));

    const result = await executeEndorseFlow({
      contract,
      signer: scopeSigner("0x00000000000000000000000000000000000000bb"),
      chainId: 31337,
      address: "0x00000000000000000000000000000000000000bb",
      personHash: "0x00000000000000000000000000000000000000000000000000000000000000aa",
      versionIndex: 2,
      endorseVersion,
      quotedFee: 10n,
      onFeeQuoteChange,
    });

    expect(onFeeQuoteChange).toHaveBeenCalledWith({
      fee: 10n,
      feeFormatted: "0.00000000000000001",
      decimals: 18,
      symbol: "DEEP",
    });
    expect(result.alreadyEndorsed).toBe(false);
    expect(tokenContract.approve).not.toHaveBeenCalled();
    expect(endorseVersion).toHaveBeenCalled();
  });

  it.each([
    ["wallet rejection", "ACTION_REJECTED"],
    ["approval failure", "CALL_EXCEPTION"],
  ])("preserves the %s error and stops before endorsement", async (_reason, code) => {
    const approvalError = Object.assign(new Error("Approval unsuccessful"), { code });
    const tokenContract = {
      recentReward: vi.fn(async () => 10n),
      balanceOf: vi.fn(async () => 100n),
      allowance: vi.fn(async () => 5n),
      approve: vi.fn().mockRejectedValue(approvalError),
      decimals: vi.fn(async () => 18),
      symbol: vi.fn(async () => "DEEP"),
    };
    createDeepTokenContractMock.mockReturnValue(tokenContract);

    const contractAddress = "0x0000000000000000000000000000000000000abc";
    const estimateGas = vi.fn();
    const contract = {
      endorsedVersionIndex: vi.fn(async () => 0),
      DEEP_FAMILY_TOKEN_CONTRACT: vi.fn(async () => "0x0000000000000000000000000000000000000def"),
      getAddress: vi.fn(async () => contractAddress),
      endorseVersionAtFee: Object.assign(vi.fn(), { estimateGas }),
    } as any;
    const endorseVersion = vi.fn();

    await expect(
      executeEndorseFlow({
        contract,
        signer: scopeSigner("0x00000000000000000000000000000000000000bb"),
        chainId: 31337,
        address: "0x00000000000000000000000000000000000000bb",
        personHash: "0x00000000000000000000000000000000000000000000000000000000000000aa",
        versionIndex: 2,
        endorseVersion,
      }),
    ).rejects.toBe(approvalError);

    expect(tokenContract.approve).toHaveBeenCalledExactlyOnceWith(contractAddress, 10n);
    expect(estimateGas).not.toHaveBeenCalled();
    expect(endorseVersion).not.toHaveBeenCalled();
  });

  it("aborts without spending when the fee drifted from the quote", async () => {
    const tokenContract = {
      recentReward: vi.fn(async () => 25n),
      balanceOf: vi.fn(async () => 100n),
      allowance: vi.fn(async () => 0n),
      approve: vi.fn(),
      decimals: vi.fn(async () => 18),
      symbol: vi.fn(async () => "DEEP"),
    };
    createDeepTokenContractMock.mockReturnValue(tokenContract);

    const contract = {
      endorsedVersionIndex: vi.fn(async () => 0),
      DEEP_FAMILY_TOKEN_CONTRACT: vi.fn(async () => "0x0000000000000000000000000000000000000def"),
      getAddress: vi.fn(async () => "0x0000000000000000000000000000000000000abc"),
      endorseVersionAtFee: Object.assign(vi.fn(), { estimateGas: vi.fn(async () => 100n) }),
    } as any;

    const onFeeQuoteChange = vi.fn();
    const endorseVersion = vi.fn();

    await expect(
      executeEndorseFlow({
        contract,
        signer: scopeSigner("0x00000000000000000000000000000000000000bb"),
        chainId: 31337,
        address: "0x00000000000000000000000000000000000000bb",
        personHash: "0x00000000000000000000000000000000000000000000000000000000000000aa",
        versionIndex: 2,
        endorseVersion,
        quotedFee: 10n,
        onFeeQuoteChange,
      }),
    ).rejects.toMatchObject({ code: "ENDORSEMENT_FEE_CHANGED" });

    // The panel learns the real fee even though the submission stopped.
    expect(onFeeQuoteChange).toHaveBeenCalledWith(
      expect.objectContaining({ fee: 25n, symbol: "DEEP" }),
    );
    expect(tokenContract.balanceOf).not.toHaveBeenCalled();
    expect(tokenContract.approve).not.toHaveBeenCalled();
    expect(endorseVersion).not.toHaveBeenCalled();
  });
});
