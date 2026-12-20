import { Interface, ZeroAddress, ZeroHash, id } from "ethers";
import Reader from "../../../abi/DeepFamilyReader.json";
import { describe, it, expect, vi } from "vitest";
import { QueryCache } from "../../../shared/cache/QueryCache";
import { makeNodeId } from "../../../shared/model";
import { createTreeReadGateway } from "./treeReadGateway";

function childPage(rows: [string, number][], hasMore: boolean, nextOffset: number) {
  return { items: rows.map(([childHash, childVersionIndex]) => ({ childHash, childVersionIndex })), hasMore, nextOffset };
}

describe("treeReadGateway listChildrenStrictAll", () => {
  it("paginates, deduplicates, and sorts child ids", async () => {
    const parentHash = "0xparent";
    const childA = "0xaaa";
    const childB = "0xbbb";
    const contract = {
      listChildren: vi.fn(),
    };
    const responses: any[] = [
      childPage([[childB, 2], [childA, 1]], true, 2),
      childPage([[childA, 1]], false, 2),
    ];
    contract.listChildren.mockImplementation(async () => responses.shift());

    const gateway = createTreeReadGateway(contract, new QueryCache());
    const childIds = await gateway.listChildrenStrictAll(parentHash, 1, { pageLimit: 2 });

    expect(childIds).toEqual([makeNodeId(childA, 1), makeNodeId(childB, 2)]);
    expect(contract.listChildren).toHaveBeenCalledTimes(2);
    expect(contract.listChildren).toHaveBeenNthCalledWith(1, parentHash, 1, 0, 2);
    expect(contract.listChildren).toHaveBeenNthCalledWith(2, parentHash, 1, 2, 2);
  });
});

describe("treeReadGateway listVersionEndorsementsAll", () => {
  it("paginates and flattens version endorsements (index, count, tokenId)", async () => {
    const personHash = "0xPerson";
    const contract = {
      listVersionEndorsements: vi.fn(),
    };
    const responses: any[] = [
      {
        items: [
          { versionIndex: 1, endorsementCount: 5, latestTokenId: "10", tokenCount: 2, pinnedTokenId: "8" },
          { versionIndex: 2, endorsementCount: 3, latestTokenId: "0", tokenCount: 0, pinnedTokenId: "0" },
        ],
        totalVersions: 3, hasMore: true, nextOffset: 2,
      },
      {
        items: [{ versionIndex: 3, endorsementCount: 9, latestTokenId: "12", tokenCount: 1, pinnedTokenId: "0" }],
        totalVersions: 3, hasMore: false, nextOffset: 3,
      },
    ];
    contract.listVersionEndorsements.mockImplementation(async () => responses.shift());

    const gateway = createTreeReadGateway(contract, new QueryCache(), "0xviewer");
    const result = await gateway.listVersionEndorsementsAll(personHash, { pageLimit: 2 });

    expect(result).toEqual([
      { versionIndex: 1, endorsementCount: 5, tokenId: "8" },
      { versionIndex: 2, endorsementCount: 3, tokenId: "0" },
      { versionIndex: 3, endorsementCount: 9, tokenId: "12" },
    ]);
    expect(contract.listVersionEndorsements).toHaveBeenCalledTimes(2);
    expect(contract.listVersionEndorsements).toHaveBeenNthCalledWith(1, personHash, 0, 2, "0xviewer");
    expect(contract.listVersionEndorsements).toHaveBeenNthCalledWith(2, personHash, 2, 2, "0xviewer");
  });
});

describe("treeReadGateway listChildrenUnionAll", () => {
  it("merges children across versions and pages with dedup", async () => {
    const parentHash = "0xparent";
    const childA = "0xaaa";
    const childB = "0xbbb";
    const contract = {
      listPersonVersions: vi.fn(async () => ({ totalVersions: 1 })),
      listChildren: vi.fn(async (_hash: string, parentVer: number, offset: number) => {
        if (parentVer === 0 && offset === 0) return childPage([[childB, 1]], true, 1);
        if (parentVer === 0 && offset === 1) return childPage([[childA, 1], [childB, 1]], false, 3);
        if (parentVer === 1 && offset === 0) return childPage([[childA, 1]], false, 1);
        return childPage([], false, offset);
      }),
    };

    const gateway = createTreeReadGateway(contract, new QueryCache());
    const result = await gateway.listChildrenUnionAll(parentHash, {
      pageLimit: 2,
      totalVersionsOptions: { ttlMs: 1000 },
    });

    expect(result.totalVersions).toBe(1);
    expect(result.childIds).toEqual([makeNodeId(childA, 1), makeNodeId(childB, 1)]);
    expect(contract.listPersonVersions).toHaveBeenCalledTimes(1);
    expect(contract.listChildren).toHaveBeenCalledTimes(3);
  });
});

describe("treeReadGateway trusted endorser reads", () => {
  it("reads one trusted source page", async () => {
    const personHash = "0xPerson";
    const accountA = "0xAaA";
    const accountB = "0xBbB";
    const contract = {
      listTrustedEndorsers: vi.fn(async () => [[accountA, accountB], 5, true, 2]),
    };

    const gateway = createTreeReadGateway(contract, new QueryCache());
    const page = await gateway.listTrustedEndorsersPage(personHash, 3, 0, 2);

    expect(page).toEqual({
      accounts: [accountA, accountB],
      totalCount: 5,
      hasMore: true,
      nextOffset: 2,
    });
    expect(contract.listTrustedEndorsers).toHaveBeenCalledWith(personHash, 3, 0, 2);
  });

  it("paginates and deduplicates trusted source accounts", async () => {
    const personHash = "0xPerson";
    const accountA = "0xAaA";
    const accountB = "0xBbB";
    const contract = {
      listTrustedEndorsers: vi.fn(),
    };
    const responses: any[] = [
      [[accountB, accountA], 3, true, 2],
      [[accountA], 3, false, 3],
    ];
    contract.listTrustedEndorsers.mockImplementation(async () => responses.shift());

    const gateway = createTreeReadGateway(contract, new QueryCache());
    const accounts = await gateway.listTrustedEndorsersAll(personHash, 1, { pageLimit: 2 });

    expect(accounts).toEqual([accountB.toLowerCase(), accountA.toLowerCase()]);
    expect(contract.listTrustedEndorsers).toHaveBeenCalledTimes(2);
    expect(contract.listTrustedEndorsers).toHaveBeenNthCalledWith(1, personHash, 1, 0, 2);
    expect(contract.listTrustedEndorsers).toHaveBeenNthCalledWith(2, personHash, 1, 2, 2);
  });

  it("limits endorsement reads to 200 accounts and stops at the first positive batch", async () => {
    const accounts = Array.from(
      { length: 401 },
      (_, i) => "0x" + (i + 1).toString(16).padStart(40, "0"),
    );
    const contract = {
      isVersionEndorsedByAny: vi.fn(async (_hash: string, _version: number, batch: string[]) =>
        batch.includes(accounts[200]),
      ),
    };
    const gateway = createTreeReadGateway(contract, new QueryCache());
    await expect(gateway.isVersionEndorsedByAny("0xPerson", 1, accounts)).resolves.toBe(true);
    expect(contract.isVersionEndorsedByAny.mock.calls.map((call) => call[2])).toEqual([
      accounts.slice(0, 200),
      accounts.slice(200, 400),
    ]);
  });

  it("normalizes trusted source account sets for visibility cache hits", async () => {
    const personHash = "0xPerson";
    const accountA = "0x00000000000000000000000000000000000000aA";
    const accountB = "0x00000000000000000000000000000000000000Bb";
    const contract = {
      isVersionEndorsedByAny: vi.fn(async () => true),
    };

    const gateway = createTreeReadGateway(contract, new QueryCache());
    await expect(
      gateway.isVersionEndorsedByAny(personHash, 2, [accountB, accountA, accountA], {
        ttlMs: 60_000,
      }),
    ).resolves.toBe(true);
    await expect(
      gateway.isVersionEndorsedByAny(personHash, 2, [accountA.toLowerCase(), accountB], {
        ttlMs: 60_000,
      }),
    ).resolves.toBe(true);
    await expect(gateway.isVersionEndorsedByAny(personHash, 2, [])).resolves.toBe(false);

    expect(contract.isVersionEndorsedByAny).toHaveBeenCalledTimes(1);
    expect(contract.isVersionEndorsedByAny).toHaveBeenCalledWith(personHash, 2, [
      accountA.toLowerCase(),
      accountB.toLowerCase(),
    ]);
  });
});

describe("version search window", () => {
  it("retries both reads after a lost block and requests only the short last window", async () => {
    const abi = new Interface(Reader.abi);
    const hash = id("person");
    const calls: string[] = [];
    let head = 1;
    const provider = {
      getNetwork: async () => ({ chainId: 1n }),
      send: async (method: string, params: any[]) => {
        if (method === "eth_chainId") return "0x1";
        if (method === "eth_getBlockByNumber") return { number: "0x1", hash: id(String(head)) };
        const { name, args } = abi.parseTransaction(params[0])!;
        calls.push(name);
        expect(params[1]).toEqual({ blockHash: id(String(head)), requireCanonical: true });
        if (name === "listPersonVersions") {
          const row = [hash, ZeroHash, ZeroHash, 201, 0, 0, head, ZeroAddress, 123];
          return abi.encodeFunctionResult(name, [[row], 201, false, 201]);
        }
        expect(args.slice(1)).toEqual([200n, 1n, ZeroAddress]);
        if (head === 1) {
          ++head;
          throw new Error("missing trie node");
        }
        return abi.encodeFunctionResult(name, [[[201, head, 9, 2, 7]], 201, false, 201]);
      },
    };
    const api = createTreeReadGateway(
      { interface: abi, target: ZeroAddress, runner: provider },
      new QueryCache(),
    );
    const page = await api.listPersonVersionsPage(hash, 200, 100);
    expect(page.versions).toMatchObject([
      {
        versionIndex: 201,
        endorsementCount: 2,
        stats: { isMinted: true, latestTokenId: "9", displayTokenId: "7" },
      },
    ]);
    expect(calls).toEqual([
      "listPersonVersions",
      "listVersionEndorsements",
      "listPersonVersions",
      "listVersionEndorsements",
    ]);
  });

  it("retains version records with unknown mint state on a stats failure", async () => {
    const reader = {
      listPersonVersions: async () => [
        [{ versionIndex: 1, endorsementCount: 5, addedBy: "Ada" }],
        1,
        false,
        1,
      ],
      listVersionEndorsements: async () => {
        throw new Error("read failed");
      },
    };
    const page = await createTreeReadGateway(reader, new QueryCache()).listPersonVersionsPage(
      "h",
      0,
      100,
    );
    expect(page.versions[0]).toMatchObject({
      versionIndex: 1,
      addedBy: "Ada",
      endorsementCount: 5,
    });
    expect(page.versions[0].stats).toBeUndefined();
  });
});
