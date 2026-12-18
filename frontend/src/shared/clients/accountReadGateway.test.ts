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
        personHashes: [personA, personB],
        versionIndices: [1n, 2n],
        endorsementCounts: [5n, 3n],
        latestTokenIds: [101n, 0n],
        endorsedTokenIds: [100n, 0n],
        totalCount: 7n,
        hasMore: true,
        nextOffset: 2n,
      })),
    };
    const gateway = createAccountReadGateway({}, reader, new QueryCache());

    const page = await gateway.listEndorsementsByAccount(ACCOUNT, 0, 2);

    expect(reader.listUserEndorsements).toHaveBeenCalledWith(ACCOUNT, 0, 2);
    expect(page.rows).toEqual([
      { personHash: personA, versionIndex: 1, endorsementCount: 5, latestTokenId: 101, endorsedTokenId: "100" },
      { personHash: personB, versionIndex: 2, endorsementCount: 3, latestTokenId: 0, endorsedTokenId: "0" },
    ]);
    expect(page.totalCount).toBe(7);
    expect(page.hasMore).toBe(true);
    expect(page.nextOffset).toBe(2);
  });

  it("falls back to walking the on-chain index when no reader is available", async () => {
    const contract = {
      userEndorsedPersonsCount: vi.fn(async () => 3n),
      userEndorsedPersonAt: vi.fn(async (_account: string, index: number) =>
        [personA, personB, "0xcccc"][Number(index)],
      ),
      endorsementOf: vi.fn(async (personHash: string) => ({
        versionIndex: personHash === personA ? 1n : 2n,
        tokenId: personHash === personA ? 4n : 0n,
      })),
      versionTokenSummary: vi.fn(async (personHash: string) => ({
        latestTokenId: personHash === personA ? 5n : 0n,
        tokenCount: personHash === personA ? 2n : 0n,
      })),
    };
    const gateway = createAccountReadGateway(contract, null, new QueryCache());

    const page = await gateway.listEndorsementsByAccount(ACCOUNT, 0, 2);

    expect(page.rows).toEqual([
      { personHash: personA, versionIndex: 1, latestTokenId: 5, endorsedTokenId: "4" },
      { personHash: personB, versionIndex: 2, latestTokenId: 0, endorsedTokenId: "0" },
    ]);
    expect(page.totalCount).toBe(3);
    expect(page.hasMore).toBe(true);
    expect(page.nextOffset).toBe(2);
    expect(contract.userEndorsedPersonAt).toHaveBeenCalledTimes(2);
    expect(contract.endorsementOf).toHaveBeenCalledTimes(2);
    expect(contract.versionTokenSummary).toHaveBeenCalledWith(personA, 1n);
  });

  it("stops at the balance when paging NFTs held by an account", async () => {
    const contract = {
      balanceOf: vi.fn(async () => 2n),
      tokenOfOwnerByIndex: vi.fn(async (_account: string, index: number) =>
        [101n, 202n][Number(index)],
      ),
      tokenRecord: vi.fn(async (tokenId: number) => ({
        personHash: tokenId === 101 ? personA : personB,
        versionIndex: 3n,
        cumulativeEndorsementCount: 5n,
      })),
      getNFTProfile: vi.fn(async (tokenId: number) => ({
        disclosureMask: tokenId === 101 ? 3n : 0n,
        nickname: tokenId === 202 ? "Skylark" : "",
        avatar: { payloadLength: tokenId === 101 ? 123n : 0n },
        identity: { gender: 2, fullName: "Ada Lovelace" },
      })),
    };
    const gateway = createAccountReadGateway(contract, null, new QueryCache());

    const page = await gateway.listNftsByOwner(ACCOUNT, 0, 10);

    expect(page.rows).toEqual([
      { tokenId: 101, personHash: personA, versionIndex: 3, fullName: "Ada Lovelace", hasAvatar: true },
      // A hidden full name must not be confused with the token nickname.
      { tokenId: 202, personHash: personB, versionIndex: 3, nickname: "Skylark", fullName: undefined, hasAvatar: false },
    ]);
    expect(page.totalCount).toBe(2);
    expect(page.hasMore).toBe(false);
    expect(page.truncated).toBe(false);
    expect(contract.tokenRecord).toHaveBeenCalledTimes(2);
  });

  it("still lists NFTs when core info is unavailable", async () => {
    const contract = {
      balanceOf: vi.fn(async () => 1n),
      tokenOfOwnerByIndex: vi.fn(async () => 101n),
      tokenRecord: vi.fn(async () => ({
        personHash: personA, versionIndex: 3n, cumulativeEndorsementCount: 0n,
      })),
      getNFTProfile: vi.fn(async () => {
        throw new Error("no core info");
      }),
    };
    const gateway = createAccountReadGateway(contract, null, new QueryCache());

    const page = await gateway.listNftsByOwner(ACCOUNT, 0, 10);
    expect(page.rows).toEqual([
      { tokenId: 101, personHash: personA, versionIndex: 3, fullName: undefined },
    ]);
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

  it("uses the viewing wallet's pin for names and links on other accounts' versions", async () => {
    const contract = {
      pinnedTokenIdOf: vi.fn().mockResolvedValueOnce(53n).mockResolvedValueOnce(0n),
      versionTokenSummary: vi.fn(async () => ({ latestTokenId: 55n, tokenCount: 2n })),
      getNFTProfile: vi.fn(async (id) => ({ disclosureMask: 1n, identity: { fullName: "NFT " + id } })),
    };
    const gateway = createAccountReadGateway(contract, null, new QueryCache(), ACCOUNT);
    const resolved = await gateway.resolveMintedIdentities([
      { personHash: personA, versionIndex: 1 }, { personHash: personB, versionIndex: 2 },
    ]);
    expect(contract.pinnedTokenIdOf).toHaveBeenCalledWith(personA, 1, ACCOUNT);
    expect(resolved[personA + ":1"]).toEqual({ tokenId: 53, fullName: "NFT 53" });
    expect(resolved[personB + ":2"]).toEqual({ tokenId: 55, fullName: "NFT 55" });
  });

  it("resolves names only for minted pairs and survives partial failures", async () => {
    const contract = {
      versionTokenSummary: vi.fn(async (personHash: string) => {
        if (personHash === personA) return { latestTokenId: 55n, tokenCount: 2n };
        if (personHash === personB) return { latestTokenId: 0n, tokenCount: 0n };
        throw new Error("unreadable");
      }),
      getNFTProfile: vi.fn(async () => ({
        disclosureMask: 1n,
        identity: { fullName: "Byron Lovelace" },
      })),
    };
    const gateway = createAccountReadGateway(contract, null, new QueryCache());

    const resolved = await gateway.resolveMintedIdentities([
      { personHash: personA, versionIndex: 1 },
      { personHash: personB, versionIndex: 2 },
      { personHash: "0xdddd", versionIndex: 3 },
    ]);

    expect(resolved).toEqual({
      [`${personA}:1`]: { tokenId: 55, fullName: "Byron Lovelace" },
    });
    // An unminted pair and an unreadable one are both simply absent.
    expect(contract.getNFTProfile).toHaveBeenCalledTimes(1);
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
