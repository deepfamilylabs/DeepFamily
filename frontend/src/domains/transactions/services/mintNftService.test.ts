import { describe, expect, it, vi } from "vitest";
import { ethers } from "ethers";
import { computeSuiteCommitment, decodeStoryRecord } from "@deepfamily/protocol-core";
import { encodePublicStoryRecord } from "../../../shared/config/storyEncoding";
import { createDeepFamilyInterface } from "../../../shared/clients/contractFactory";
import {
  executeMintFlow,
  type ExecuteMintFlowParams,
  type MintPersonVersionNFTFn,
} from "./mintNftService";

describe("mintService executeMintFlow", () => {
  const publicData = {
    birthCutoff: 20080101,
    profile: {
      nickname: "A",
      disclosureMask: 1,
      identity: {fullName: "Test", isBirthBC: false, birthYear: 0, birthMonth: 0, birthDay: 0, gender: 0},
      supplement: { birthPlace: "", isDeathBC: false, deathYear: 0, deathMonth: 0, deathDay: 0, deathPlace: "" },
    },
    avatar: "0x",
  };
  const suiteCommitment = computeSuiteCommitment(1);
  const biographyContract = "0x0000000000000000000000000000000000000abc";
  const biographyOwner = "0x00000000000000000000000000000000000000aa";
  const biographyPerson = `0x${"bb".repeat(32)}`;
  const initialBiographyInput = (story: string): ExecuteMintFlowParams => ({
    contract: {
      endorsementOf: vi.fn(async () => ({ versionIndex: 2n, tokenId: 0n })),
      getAddress: vi.fn(async () => biographyContract),
    },
    address: biographyOwner,
    personHash: biographyPerson,
    versionIndex: 2,
    selfSuiteId: 1,
    proofEnvelope: {},
    publicSignals: {
      identityCommitment: 1n,
      disclosureBinding: 2n,
      minter: 3n,
      suiteCommitment,
    },
    ...publicData,
    story,
    mintPersonVersionNFT: vi.fn<MintPersonVersionNFTFn>().mockResolvedValue({
      logs: [{ address: biographyContract, ...createDeepFamilyInterface().encodeEventLog(
        "PersonNFTMinted", [biographyPerson, 1n, biographyOwner, 2n, 1n, 123n],
      ) }],
    }),
  });

  it.each([undefined, "  家族纪事 😀 e\u0301  "])(
    "archives the initial title exactly, defaulting an omitted title to empty (%s)",
    async (storyTitle) => {
      const story = "  Life story\r\n生平 😀  ";
      const input = { ...initialBiographyInput(story), storyTitle };
      await executeMintFlow(input);
      const args = vi.mocked(input.mintPersonVersionNFT).mock.calls[0];
      const payload = args[6];
      expect(decodeStoryRecord(payload)).toMatchObject({
        title: storyTitle ?? "",
        content: story,
        recordType: 0,
      });
      expect(args[7]).toBe(ethers.keccak256(payload));
      expect(args[4].supplement).not.toHaveProperty("storyTitle");
      if (storyTitle) {
        const untitled = encodePublicStoryRecord({
          title: "",
          content: story,
          recordType: 0,
          attachmentURI: "",
        });
        expect(args[7]).not.toBe(ethers.keccak256(untitled));
      }
    },
  );

  it("filters unselected fields again before calling the contract", async () => {
    const input = initialBiographyInput("");
    input.profile = {
      ...input.profile,
      identity: { ...input.profile.identity, birthYear: 1815, gender: 2 },
      supplement: { ...input.profile.supplement, birthPlace: "Private town" },
    };
    await executeMintFlow(input);
    const args = vi.mocked(input.mintPersonVersionNFT).mock.calls[0];
    expect(args[4]).toEqual(publicData.profile);
    expect(args[6]).toBe("0x");
  });

  it("rejects an event that disclosed a different set of fields", async () => {
    const input = initialBiographyInput("");
    input.profile = { ...input.profile, disclosureMask: 0 };
    await expect(executeMintFlow(input)).rejects.toMatchObject({
      transactionConfirmed: true, verificationFailure: "mismatch",
    });
  });

  it("rejects a title without story content before requesting any mint", async () => {
    const input = { ...initialBiographyInput(""), storyTitle: "  A title  " };
    await expect(executeMintFlow(input)).rejects.toThrow(
      "Add biography content before setting a title",
    );
    expect(input.mintPersonVersionNFT).not.toHaveBeenCalled();
    expect(input.contract.endorsementOf).not.toHaveBeenCalled();
  });

  it("returns requiresEndorsement when the wallet has not endorsed the target version", async () => {
    const contract = {
      endorsementOf: vi.fn(async () => ({ versionIndex: 1n, tokenId: 0n })),
    };

    const result = await executeMintFlow({
      contract,
      address: "0x00000000000000000000000000000000000000aa",
      personHash: "0x00000000000000000000000000000000000000000000000000000000000000bb",
      versionIndex: 2,
      selfSuiteId: 1,
      proofEnvelope: {},
      publicSignals: {
        identityCommitment: 1n,
        disclosureBinding: 2n,
        minter: 3n,
        suiteCommitment,
      },
      ...publicData,
      mintPersonVersionNFT: vi.fn(),
    });

    expect(result).toEqual({ requiresEndorsement: true });
  });

  it("rejects a disclosure proof whose suite commitment differs from the registered suite", async () => {
    const contract = { endorsementOf: vi.fn() };
    await expect(
      executeMintFlow({
        contract,
        address: "0x00000000000000000000000000000000000000aa",
        personHash: `0x${"bb".repeat(32)}`,
        versionIndex: 2,
        selfSuiteId: 1,
        proofEnvelope: {},
        publicSignals: {
          identityCommitment: 1n,
          disclosureBinding: 2n,
          minter: 3n,
          suiteCommitment: 4n,
        },
        ...publicData,
        mintPersonVersionNFT: vi.fn(),
      }),
    ).rejects.toThrow(/registered identity suite/i);
    expect(contract.endorsementOf).not.toHaveBeenCalled();
  });

  it("uses the NFT from the matching receipt event even when another mint appears first", async () => {
    const eventInterface = createDeepFamilyInterface();
    const mintEvent = eventInterface.getEvent("PersonNFTMinted");
    if (!mintEvent) {
      throw new Error("PersonNFTMinted event ABI missing");
    }
    const contractAddress = "0x0000000000000000000000000000000000000abc";
    const encodedLog = eventInterface.encodeEventLog(mintEvent, [
      "0x00000000000000000000000000000000000000000000000000000000000000aa",
      9007199254740993n,
      "0x00000000000000000000000000000000000000bb",
      2n,
      1n,
      123n,
    ]);
    const anotherMint = eventInterface.encodeEventLog(mintEvent, [
      "0x00000000000000000000000000000000000000000000000000000000000000aa",
      9007199254740994n,
      "0x00000000000000000000000000000000000000cc",
      2n,
      2n,
      123n,
    ]);

    const contract = {
      endorsementOf: vi.fn(async () => ({ versionIndex: 2n, tokenId: 0n })),
      getAddress: vi.fn(async () => contractAddress),
      runner: {
        provider: { getBlockNumber: async () => 12,
          getNetwork: vi.fn(async () => ({ chainId: 31337n })),
        },
      },
    };
    const mintPersonVersionNFT = vi.fn(async () => ({
      transactionHash: "0xtxhash",
      blockNumber: 77,
      logs: [
        { address: contractAddress, ...anotherMint },
        {
          address: contractAddress,
          topics: encodedLog.topics,
          data: encodedLog.data,
        },
      ],
    }));

    const result = await executeMintFlow({
      contract,
      address: "0x00000000000000000000000000000000000000bb",
      personHash: "0x00000000000000000000000000000000000000000000000000000000000000aa",
      versionIndex: 2,
      selfSuiteId: 1,
      proofEnvelope: { proof: "ok" },
      publicSignals: {
        identityCommitment: 1n,
        disclosureBinding: 2n,
        minter: 3n,
        suiteCommitment,
      },
      ...publicData,
      mintPersonVersionNFT,
    });

    expect(result.requiresEndorsement).toBe(false);
    if (result.requiresEndorsement) {
      throw new Error("Expected a minted result");
    }
    expect(mintPersonVersionNFT).toHaveBeenCalledTimes(1);
    expect(mintPersonVersionNFT).toHaveBeenCalledWith(
      { proof: "ok" },
      {
        identityCommitment: 1n,
        disclosureBinding: 2n,
        minter: 3n,
        suiteCommitment,
      },
      2,
      publicData.birthCutoff,
      publicData.profile,
      publicData.avatar,
      "0x",
      ethers.keccak256("0x"),
    );
    expect(result.tokenId).toBe("9007199254740993");
    expect(result.event?.disclosureMask).toBe(1);
    expect(result.event?.owner).toBe("0x00000000000000000000000000000000000000bb");
    expect(result.transactionHash).toBe("0xtxhash");
  });
});
