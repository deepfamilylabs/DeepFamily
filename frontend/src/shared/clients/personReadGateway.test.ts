import { ethers } from "ethers";
import {
  encodeStoryRecord,
  STORY_BIOGRAPHY_SCHEMA_ID,
  STORY_ENVELOPE_SCHEMA_ID,
} from "@deepfamily/protocol-core";
import { describe, expect, it, vi } from "vitest";
import DeepFamilyReader from "../../abi/DeepFamilyReader.json";
import { QueryCache } from "../cache/QueryCache";
import { vdKey } from "../cache/queryKeys";
import { createPersonReadGateway } from "./personReadGateway";

describe("personReadGateway", () => {
  it("decodes both detail queries with the Reader ABI and keeps active and lifetime counts distinct", async () => {
    const abi = new ethers.Interface(DeepFamilyReader.abi);
    const decode = (name: string, fields: unknown[]) =>
      abi.decodeFunctionResult(name, abi.encodeFunctionResult(name, fields));
    const hash = ethers.id("person");
    const version = [
      hash, ethers.ZeroHash, ethers.ZeroHash, 2n, 0n, 0n, 7n, ethers.ZeroAddress, 123n,
    ];
    const core = [
      "Ada", 63n, ["Alice", 2, false, 1980, 1, 2],
      ["HK", false, 0, 0, 0, ""],
      [ethers.ZeroHash, ethers.ZeroAddress, 0n, 0n],
    ];
    const gateway = createPersonReadGateway({
      getVersionDetails: async () => decode("getVersionDetails", [version, 42n, 3n, 41n]),
      getNFTDetails: async () => decode("getNFTDetails", [version, core, 19n]),
      getStorySummaries: async () => [{ state: { totalRecords: 0n } }],
    }, new QueryCache());

    await expect(gateway.getVersionDetails(hash, 2)).resolves.toMatchObject({
      endorsementCount: 7, latestTokenId: "42", pinnedTokenId: "41", displayTokenId: "41", tokenCount: 3,
    });
    await expect(gateway.getNFTDetails("41")).resolves.toMatchObject({
      personHash: hash, versionIndex: 2, endorsementCount: 7, cumulativeEndorsementCount: 19n,
      core: { nickname: "Ada", fullName: "Alice", disclosureMask: 63 },
    });
  });

  it("deduplicates nodes and pins, keeps missing and unminted versions distinct and isolates a broken profile", async () => {
    const viewer = "0x0000000000000000000000000000000000000021";
    const h = ethers.id("person");
    const tokenId = (1n << 64n) - 1n;
    const reader = {
      getVersionDetailsBatch: vi.fn(async (pairs: {versionIndex: number}[], from: string) => {
        expect(from).toBe(viewer);
        return {
          summaries: pairs.map(({versionIndex: v}) => ({
            exists: v !== 4, latestTokenId: v === 3 || v === 4 ? 0n : tokenId,
            pinnedTokenId: v === 1 ? 1n : 0n, tokenCount: v === 1 ? 2n : 0n,
          })),
          records: pairs.map(({versionIndex}) => ({ personHash: h, versionIndex, addedBy: viewer, endorsementCount: tokenId })),
        };
      }),
      getNFTProfiles: vi.fn(async (ids: string[]) => {
        if (ids.includes(String(tokenId))) throw new Error("bad profile");
        return ids.map(() => ({ disclosureMask: 0, nickname: "Pinned", identity: { fullName: "secret" } }));
      }),
    };
    const gateway = createPersonReadGateway(reader, new QueryCache(), viewer);
    const rows = await gateway.readNodes([1, 2, 3, 4, 1].map(v => ({h,v})), () => true);
    expect(reader.getVersionDetailsBatch).toHaveBeenCalledOnce();
    expect(reader.getVersionDetailsBatch.mock.calls[0][0]).toHaveLength(4);
    expect(reader.getNFTProfiles.mock.calls[0][0]).toEqual(["1", String(tokenId)]);
    expect(rows[0]).toMatchObject({
      version: { version: {addedBy: viewer}, displayTokenId: "1", latestTokenId: String(tokenId), endorsementCount: String(tokenId) },
      core: {nickname: "Pinned", fullName: undefined},
    });
    expect(rows[4]).toEqual(rows[0]);
    expect(rows[1].version?.displayTokenId).toBe(String(tokenId));
    expect(rows[1].error).toEqual(new Error("bad profile"));
    expect(rows[2].version?.displayTokenId).toBe("0");
    expect(rows[3].version).toBeUndefined();
    expect(rows[3].error).toBeUndefined();
  });

  it("fetches 201 complete versions and 51 requested profiles in four bounded calls", async () => {
    const h = ethers.id("person");
    const reader = {
      getVersionDetailsBatch: vi.fn(async (pairs: {versionIndex: number}[]) => ({
        summaries: pairs.map(({versionIndex}) => ({ exists: true, latestTokenId: versionIndex, pinnedTokenId: 0n, tokenCount: 1n })),
        records: pairs.map(({versionIndex}) => ({personHash: h, versionIndex, fatherHash: ethers.id("father")})),
      })),
      getNFTProfiles: vi.fn(async (ids: string[]) => ids.map(nickname => ({ disclosureMask: 0, nickname }))),
    };
    const gateway = createPersonReadGateway(reader, new QueryCache());
    const rows = await gateway.readNodes(Array.from({length:201},(_,i)=>({h,v:i+1})), ({v})=>v>150);
    expect(reader.getVersionDetailsBatch.mock.calls.map(([pairs])=>pairs.length)).toEqual([200,1]);
    expect(reader.getNFTProfiles.mock.calls.map(([ids])=>ids.length)).toEqual([50,1]);
    expect(rows[200]).toMatchObject({version:{version:{fatherHash: ethers.id("father")}},core:{nickname:"201"}});
  });

  it("caches version details and triggers cache hooks", async () => {
    const contract = {
      getVersionDetails: vi.fn(async () => [
        {
          personHash: "0xabc",
          fatherHash: "0xfather",
          motherHash: "0xmother",
          versionIndex: 2,
          fatherVersionIndex: 1,
          motherVersionIndex: 2,
          addedBy: "0xadder",
          timestamp: 123,
          endorsementCount: 7n,
        },
        42n,
        2n,
      ]),
    };
    const cache = new QueryCache();
    const gateway = createPersonReadGateway(contract, cache);
    const onCacheHit = vi.fn();
    const onCacheMiss = vi.fn();
    const onFetched = vi.fn();

    const first = await gateway.getVersionDetails("0xabc", 2, {
      ttlMs: 60_000,
      onCacheHit,
      onCacheMiss,
      onFetched,
    });

    const second = await gateway.getVersionDetails("0xabc", 2, {
      ttlMs: 60_000,
      onCacheHit,
      onCacheMiss,
      onFetched,
    });

    expect(first).toEqual({
      version: {
        personHash: "0xabc",
        fatherHash: "0xfather",
        motherHash: "0xmother",
        versionIndex: "2",
        fatherVersionIndex: "1",
        motherVersionIndex: "2",
        addedBy: "0xadder",
        timestamp: 123,
      },
      endorsementCount: 7,
      latestTokenId: "42",
      pinnedTokenId: "0",
      displayTokenId: "42",
      isMinted: true, isPinned: false,
      tokenCount: 2,
    });
    expect(second).toEqual(first);
    expect(contract.getVersionDetails).toHaveBeenCalledTimes(1);
    expect(onCacheMiss).toHaveBeenCalledTimes(1);
    expect(onFetched).toHaveBeenCalledTimes(1);
    expect(onCacheHit).toHaveBeenCalledTimes(1);
  });

  it("keeps the refreshed representative when a request from before mint resolves later", async () => {
    const version = { personHash: "0xabc", versionIndex: 2n, endorsementCount: 7n };
    const olderResult = [version, 41n, 1n] as const;
    const freshResult = [version, 42n, 2n] as const;
    let resolveOlder!: (value: typeof olderResult) => void;
    const beforeMint = new Promise<typeof olderResult>((resolve) => {
      resolveOlder = resolve;
    });
    const contract = {
      getVersionDetails: vi.fn().mockReturnValueOnce(beforeMint).mockResolvedValue(freshResult),
    };
    const cache = new QueryCache();
    const gateway = createPersonReadGateway(contract, cache);
    const options = { ttlMs: 60_000 };

    const olderRequest = gateway.getVersionDetails("0xabc", 2, options);
    cache.clear(vdKey("0xabc", 2));
    await expect(gateway.getVersionDetails("0xabc", 2, options)).resolves.toMatchObject({
      latestTokenId: "42",
      pinnedTokenId: "0",
      displayTokenId: "42",
      isMinted: true, isPinned: false,
      tokenCount: 2,
    });
    resolveOlder(olderResult);
    await expect(olderRequest).resolves.toMatchObject({ displayTokenId: "41" });
    await expect(gateway.getVersionDetails("0xabc", 2, options)).resolves.toMatchObject({
      latestTokenId: "42",
      pinnedTokenId: "0",
      displayTokenId: "42",
      isMinted: true, isPinned: false,
      tokenCount: 2,
    });
    expect(contract.getVersionDetails).toHaveBeenCalledTimes(2);
  });

  it("deduplicates inflight nft detail requests", async () => {
    let resolveRequest: ((value: any) => void) | undefined;
    const contract = {
      getStorySummaries: vi.fn().mockResolvedValue([{ state: { totalRecords: 0n } }]),
      getNFTDetails: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveRequest = resolve;
          }),
      ),
    };
    const gateway = createPersonReadGateway(contract, new QueryCache());

    const p1 = gateway.getNFTDetails("42", { ttlMs: 60_000 });
    const p2 = gateway.getNFTDetails("42", { ttlMs: 60_000 });

    expect(contract.getNFTDetails).toHaveBeenCalledTimes(1);

    resolveRequest?.([
      {
        personHash: "0xabc",
        versionIndex: 2n,
        fatherHash: "0xfather",
        endorsementCount: 9n,
      },
      {
        disclosureMask: 63n, identity: { fullName: "Alice", gender: 2, birthYear: 1990, birthMonth: 5, birthDay: 10, isBirthBC: false },
        supplement: { birthPlace: "HK", story: "hello" },
      },
      14n,
    ]);

    const [first, second] = await Promise.all([p1, p2]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      personHash: "0xabc",
      versionIndex: 2,
      version: {
        fatherHash: "0xfather",
      },
      core: {
        fullName: "Alice",
        gender: 2,
        birthYear: 1990,
        birthMonth: 5,
        birthDay: 10,
        birthPlace: "HK",
        nftPublicStory: undefined,
      },
      endorsementCount: 9,
      cumulativeEndorsementCount: 14n,
    });
  });

  it("keeps NFT details available and retries a failed biography independently of the core cache", async () => {
    const bytes = encodeStoryRecord({ title: "Life", content: "Verified", recordType: 0, attachmentURI: "" });
    const pointer = "0x0000000000000000000000000000000000000011";
    const ref = {
      blob: { pointer, payloadHash: ethers.keccak256(bytes), payloadLength: bytes.length, segmentCount: 1 },
      schemaId: STORY_BIOGRAPHY_SCHEMA_ID,
      author: "0x0000000000000000000000000000000000000033",
      timestamp: 12n,
    };
    const contract = {
      getNFTDetails: vi.fn().mockResolvedValue([
        { personHash: "0xabc", versionIndex: 2n, endorsementCount: 9n },
        { disclosureMask: 1n, identity: { fullName: "Alice" } },
        14n,
      ]),
      runner: {
        getNetwork: async () => ({ chainId: 31337n }),
        getCode: vi.fn().mockResolvedValue("0x00ff"),
      },
      ARCHIVE: async () => "0x0000000000000000000000000000000000000022",
      getStorySummaries: vi.fn().mockRejectedValueOnce(new Error("archive unavailable"))
        .mockResolvedValue([{ state: { totalRecords: 1n }, initial: ref }]),
      listStoryRecords: vi.fn().mockResolvedValue({ records: [ref] }),
    };
    const gateway = createPersonReadGateway(contract, new QueryCache());
    const read = () => gateway.getNFTDetails("42", { ttlMs: 60_000 });
    for (const _failure of ["RPC", "corrupt payload"]) {
      const partial = await read();
      expect(partial).toMatchObject({
        core: { fullName: "Alice", biographyUnavailable: true },
        versionIndex: 2, endorsementCount: 9, cumulativeEndorsementCount: 14n,
      });
      expect(partial.core.nftPublicStory).toBeUndefined();
    }
    await expect(gateway.listStoryRecordsPage("42", 0, 1)).rejects.toThrow();
    contract.runner.getCode.mockResolvedValue(ethers.concat(["0x00", bytes]));
    const recovered = await read();
    expect(recovered.core).toMatchObject({ fullName: "Alice", nftPublicStory: "Verified", nftPublicStoryTitle: "Life" });
    expect(recovered.core.biographyUnavailable).toBeUndefined();
    expect(await read()).toEqual(recovered);
    expect(contract.runner.getCode).toHaveBeenCalledTimes(3);
    expect(contract.getNFTDetails).toHaveBeenCalledTimes(1);
  });

  it("skips ordinary story payloads and propagates core read failures", async () => {
    const contract = {
      getNFTDetails: vi.fn().mockRejectedValueOnce(new Error("NFT missing")).mockResolvedValue([
        { personHash: "0xabc", versionIndex: 1n }, { disclosureMask: 1n, identity: { fullName: "Alice" } },
      ]),
      getStorySummaries: vi.fn().mockResolvedValue([{ state: { totalRecords: 1n }, initial: { schemaId: STORY_ENVELOPE_SCHEMA_ID } }]),
      ARCHIVE: vi.fn(),
      runner: { getNetwork: vi.fn() },
    };
    const gateway = createPersonReadGateway(contract, new QueryCache());
    await expect(gateway.getNFTDetails("42")).rejects.toThrow("NFT missing");
    expect(contract.getStorySummaries).not.toHaveBeenCalled();
    const details = await gateway.getNFTDetails("42");
    expect(details.core.fullName).toBe("Alice");
    expect(details.core.biographyUnavailable).toBeUndefined();
    expect(contract.ARCHIVE).not.toHaveBeenCalled();
  });

  it("caches StoryState and verifies canonical records from bytecode", async () => {
    const bytes = encodeStoryRecord({
      title: "First journey 😀",
      content: "hello 🙂",
      recordType: 1,
      attachmentURI: "",
    });
    const pointer = "0x0000000000000000000000000000000000000011";
    const archive = "0x0000000000000000000000000000000000000022";
    const author = "0x0000000000000000000000000000000000000033";
    const ref = {
      blob: {
        pointer,
        payloadHash: ethers.keccak256(bytes),
        payloadLength: bytes.length,
        segmentCount: 1,
      },
      schemaId: STORY_ENVELOPE_SCHEMA_ID,
      author,
      timestamp: 12n,
    };
    const getCode = vi.fn(async () => ethers.hexlify(ethers.concat(["0x00", bytes])));
    const contract = {
      runner: { getNetwork: async () => ({ chainId: 31337n }), getCode },
      ARCHIVE: async () => archive,
      getStorySummaries: vi.fn(async () => [{ initial: ref, state: {
        totalRecords: 1n,
        totalPayloadLength: BigInt(bytes.length),
        recordsHead: ethers.ZeroHash,
        lastUpdateTime: 12n,
        isSealed: false,
      } }]),
      listStoryRecords: vi.fn(async () => ({
        records: [ref],
        totalRecords: 1n,
        hasMore: false,
        nextOffset: 1n,
      })),
    };
    const gateway = createPersonReadGateway(contract, new QueryCache());
    const one = await gateway.getStoryMetadata("42", { ttlMs: 60000 });
    const two = await gateway.getStoryMetadata("42", { ttlMs: 60000 });
    expect(one).toEqual(two);
    expect(one.totalRecords).toBe(1);
    expect(one.totalPayloadLength).toBe(bytes.length);
    expect(contract.getStorySummaries).toHaveBeenCalledTimes(1);
    expect(contract.getStorySummaries).toHaveBeenCalledWith(["42"]);
    expect(one.biographyPayloadLength).toBeUndefined();
    const { records } = await gateway.listStoryRecordsPage("42", 0, 10);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      title: "First journey 😀",
      content: "hello 🙂",
      recordIndex: 0,
      recordType: 1,
      schemaId: STORY_ENVELOPE_SCHEMA_ID,
      unsupportedSchema: false,
      rawPayload: ethers.hexlify(bytes),
    });
    expect(getCode).toHaveBeenCalledWith(pointer, "latest");
  });

  it("identifies the biography in metadata without downloading or decoding its payload", async () => {
    const contract = {
      getStorySummaries: vi.fn().mockResolvedValue([{ state: {
        totalRecords: 2n,
        totalPayloadLength: 300n,
        recordsHead: ethers.id("head"),
        lastUpdateTime: 12n,
        isSealed: false,
      }, initial: {
        schemaId: STORY_BIOGRAPHY_SCHEMA_ID,
        blob: { payloadLength: 200n },
      } }]),
    };
    const gateway = createPersonReadGateway(contract, new QueryCache());
    const metadata = await gateway.getStoryMetadata("42");
    expect(metadata).toMatchObject({
      totalRecords: 2,
      totalPayloadLength: 300,
      biographyPayloadLength: 200,
    });
    contract.getStorySummaries.mockResolvedValue([{ state: {
      totalRecords: 0n,
      totalPayloadLength: 0n,
      recordsHead: ethers.ZeroHash,
      lastUpdateTime: 0n,
      isSealed: false,
    } }]);
    expect((await gateway.getStoryMetadata("43")).biographyPayloadLength).toBeUndefined();
    expect(contract.getStorySummaries).toHaveBeenCalledTimes(2);
  });

  it("parses endorsement pages and preserves verified unknown Story schemas", async () => {
    const payload = "0x1234";
    const schemaId = ethers.id("future schema");
    const ref = {
      blob: {
        pointer: "0x0000000000000000000000000000000000000011",
        payloadHash: ethers.keccak256(payload),
        payloadLength: 2n,
        segmentCount: 1n,
      },
      schemaId,
      author: "0x0000000000000000000000000000000000000033",
      timestamp: 12n,
    };
    const contract = {
      runner: { getNetwork: async () => ({ chainId: 31337n }), getCode: async () => "0x001234" },
      ARCHIVE: async () => "0x0000000000000000000000000000000000000022",
      listVersionEndorsements: vi.fn(async () => ({
        items: [
          { versionIndex: 1n, endorsementCount: 3n, latestTokenId: 10n, tokenCount: 2n, pinnedTokenId: 9n },
          { versionIndex: 2n, endorsementCount: 5n, latestTokenId: 11n, tokenCount: 1n, pinnedTokenId: 0n },
        ],
        totalVersions: 7n, hasMore: true, nextOffset: 2n,
      })),
      listStoryRecords: vi.fn(async () => ({
        records: [ref],
        totalRecords: 3n,
        hasMore: true,
        nextOffset: 1n,
      })),
    };
    const gateway = createPersonReadGateway(contract, new QueryCache());
    await expect(gateway.listVersionEndorsements("0xabc", 0, 2)).resolves.toEqual({
      rows: [
        {versionIndex: 1, endorsementCount: 3, latestTokenId: "10", pinnedTokenId: "9", displayTokenId: "9", isMinted: true, isPinned: true, tokenCount: 2},
        {versionIndex: 2, endorsementCount: 5, latestTokenId: "11", pinnedTokenId: "0", displayTokenId: "11", isMinted: true, isPinned: false, tokenCount: 1},
      ],
      totalVersions: 7,
      hasMore: true,
      nextOffset: 2,
    });
    const page = await gateway.listStoryRecordsPage("42", 0, 1);
    expect(page).toMatchObject({
      totalRecords: 3,
      hasMore: true,
      nextOffset: 1,
      records: [
        {
          title: "",
          recordIndex: 0,
          content: "",
          rawPayload: payload,
          schemaId,
          unsupportedSchema: true,
        },
      ],
    });
  });
});
