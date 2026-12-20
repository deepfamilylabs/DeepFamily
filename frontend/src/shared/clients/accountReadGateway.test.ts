import { describe, expect, it, vi } from "vitest";
import { QueryCache } from "../cache/QueryCache";
import { createAccountReadGateway } from "./accountReadGateway";

const ACCOUNT = "0x00000000000000000000000000000000000000aa";
const personA = "0xaaaa";
const personB = "0xbbbb";

describe("accountReadGateway", () => {
  it("reads account endorsements through the reader in one call", async () => {
    const reader = {
      listUserEndorsements: vi.fn(async () => ({
        items: [
          { personHash: personA, versionIndex: 1n, endorsementCount: 5n, latestTokenId: 101n, endorsedTokenId: 100n },
          { personHash: personB, versionIndex: 2n, endorsementCount: 3n, latestTokenId: 0n, endorsedTokenId: 0n },
        ],
        totalCount: 7n,
        hasMore: true,
        nextOffset: 2n,
      })),
    };
    const gateway = createAccountReadGateway({}, reader, new QueryCache());

    const page = await gateway.listEndorsementsByAccount(ACCOUNT, 0, 2);

    expect(reader.listUserEndorsements).toHaveBeenCalledWith(ACCOUNT, 0, 2);
    expect(page.rows).toEqual([
      {
        personHash: personA,
        versionIndex: 1,
        endorsementCount: 5,
        latestTokenId: "101",
        isMinted: true,
        target: { kind: "nft", tokenId: "100" },
      },
      {
        personHash: personB,
        versionIndex: 2,
        endorsementCount: 3,
        latestTokenId: "0",
        isMinted: false,
        target: { kind: "contributor" },
      },
    ]);
    expect(page.totalCount).toBe(7);
    expect(page.hasMore).toBe(true);
    expect(page.nextOffset).toBe(2);
  });

  it("keeps every owner record when a single profile is unreadable", async () => {
    const items = [1n, 2n, 3n].map((tokenId) => ({
      tokenId,
      versionIndex: 1n,
      personHash: personA,
    }));
    const reader = {
      listOwnedNFTs: vi.fn().mockRejectedValue(new Error("unreadable")),
      listOwnedRecords: vi.fn(async () => ({
        items,
        totalCount: 3n,
        hasMore: false,
        nextOffset: 3n,
      })),
      getNFTProfiles: vi.fn(async (ids: string[]) => {
        if (ids.includes("2")) throw new Error("bad profile");
        return ids.map((id) => ({
          disclosureMask: 0,
          nickname: id,
          identity: { fullName: "hidden" },
        }));
      }),
    };
    const gateway = createAccountReadGateway({}, reader, new QueryCache());
    const page = await gateway.listNftsByOwner(ACCOUNT, 0, 10);
    expect(page.rows.map((row) => row.tokenId)).toEqual([1, 2, 3]);
    expect(page.rows[0]).toMatchObject({ nickname: "1", fullName: undefined });
    expect(page.rows[1]).toMatchObject({ profileUnavailable: true });
    expect(page.rows[2].nickname).toBe("3");
    expect(reader.listOwnedRecords).toHaveBeenCalledOnce();
    expect(reader.getNFTProfiles).toHaveBeenCalledTimes(5);
  });

  it("rejects a truncated ownership response", async () => {
    const reader = {
      listOwnedNFTs: async () => ({ totalCount: 3, items: [], hasMore: false, nextOffset: 3 }),
    };
    await expect(
      createAccountReadGateway({}, reader, new QueryCache()).listNftsByOwner(ACCOUNT, 0, 3),
    ).rejects.toThrow(/Inconsistent/);
  });

  it("reads creator versions from logs newest-first and caches the scan", async () => {
    const queryFilter = vi.fn(async () => [
      { args: { personHash: personA, versionIndex: 1n, timestamp: 11n }, blockNumber: 10 },
      { args: { personHash: personB, versionIndex: 2n, timestamp: 22n }, blockNumber: 20 },
    ]);
    const contract = {
      runner: { provider: { getBlockNumber: vi.fn(async () => 100) } },
      filters: { PersonVersionAdded: vi.fn(() => "FILTER") },
      queryFilter,
    };
    const cache = new QueryCache();
    const gateway = createAccountReadGateway(contract, null, cache);

    const first = await gateway.listVersionsByCreator(ACCOUNT, 0, 10);

    expect(contract.filters.PersonVersionAdded).toHaveBeenCalledWith(null, null, ACCOUNT);
    expect(first.rows).toEqual([
      { personHash: personB, versionIndex: 2, blockNumber: 20, timestamp: 22 },
      { personHash: personA, versionIndex: 1, blockNumber: 10, timestamp: 11 },
    ]);
    expect(first.totalCount).toBe(2);
    expect(first.truncated).toBe(false);
    expect(queryFilter).toHaveBeenCalledTimes(1);

    // Second page comes from the cached scan, not another log sweep.
    const second = await gateway.listVersionsByCreator(ACCOUNT, 1, 10);
    expect(queryFilter).toHaveBeenCalledTimes(1);
    expect(second.rows).toHaveLength(1);
    expect(second.rows[0].personHash).toBe(personA);
  });

  it("deduplicates versions and profiles, preferring the viewer's pin over the latest mint", async () => {
    const pairs = [personA, personB, "0xcccc", "0xdddd"].map((personHash, i) => ({
      personHash,
      versionIndex: i + 1,
    }));
    const reader = {
      getVersionSummaries: vi.fn(async () => [
        { exists: true, latestTokenId: 55n, pinnedTokenId: 53n },
        { exists: true, latestTokenId: 53n, pinnedTokenId: 0n },
        { exists: true, latestTokenId: 0n, pinnedTokenId: 0n },
        { exists: false },
      ]),
      getNFTProfiles: vi.fn(async () => [{ disclosureMask: 1n, identity: { fullName: "NFT 53" } }]),
    };
    const gateway = createAccountReadGateway({}, reader, new QueryCache(), ACCOUNT);
    const resolved = await gateway.resolveMintedIdentities([...pairs, pairs[0]]);
    expect(reader.getVersionSummaries).toHaveBeenCalledWith(pairs, ACCOUNT);
    expect(reader.getNFTProfiles).toHaveBeenCalledWith(["53"]);
    expect(Object.keys(resolved)).toEqual([personA + ":1", personB + ":2"]);
    expect(resolved[personA + ":1"]).toEqual({ tokenId: 53, fullName: "NFT 53" });
    expect(resolved[personB + ":2"]).toEqual(resolved[personA + ":1"]);
  });

  it("keeps confirmed token IDs and marks failed labels separately from unminted versions", async () => {
    const reader = {
      getVersionSummaries: vi
        .fn()
        .mockResolvedValueOnce([
          { exists: true, latestTokenId: 9n, pinnedTokenId: 0n },
          { exists: true, latestTokenId: 0n, pinnedTokenId: 0n },
        ])
        .mockRejectedValueOnce(new Error("unavailable")),
      getNFTProfiles: vi.fn().mockRejectedValue(new Error("unavailable")),
    };
    const gateway = createAccountReadGateway({}, reader, new QueryCache(), ACCOUNT);
    const pairs = [personA, personB].map((personHash) => ({ personHash, versionIndex: 1 }));
    expect(await gateway.resolveMintedIdentities(pairs)).toEqual({
      [personA + ":1"]: { tokenId: 9, profileUnavailable: true },
    });
    expect(await gateway.resolveMintedIdentities([pairs[1]])).toEqual({
      [personB + ":1"]: { profileUnavailable: true },
    });
  });

  it("fails loudly when no provider is reachable for the log scan", async () => {
    const gateway = createAccountReadGateway(
      { filters: { PersonVersionAdded: vi.fn() } },
      null,
      new QueryCache(),
    );
    await expect(gateway.listVersionsByCreator(ACCOUNT, 0, 10)).rejects.toThrow(
      /No provider available/,
    );
  });
});
