import { encodeStoryRecord, STORY_ENVELOPE_SCHEMA_ID } from "@deepfamily/protocol-core";
import { Interface, ZeroAddress, ZeroHash, id, keccak256, concat, toQuantity } from "ethers";
import { describe, expect, it, vi } from "vitest";
import Reader from "../../abi/DeepFamilyReader.json";
import { QueryCache } from "../cache/QueryCache";
import { createAccountReadGateway } from "./accountReadGateway";
import { createPersonReadGateway } from "./personReadGateway";
import {
  createSnapshotReader,
  InvalidatedSnapshot,
  type ReadCursor,
  type Snapshot,
} from "./readSnapshot";

const abi = new Interface(Reader.abi);
const owner = "0x0000000000000000000000000000000000000001";
const target = "0x0000000000000000000000000000000000000002";
const hash = id("person");
const large = 2n ** 53n + 1n;

function fixture(total: number | bigint = 100) {
  const cache = new QueryCache();
  const head = { number: "0x10", hash: id("head") };
  const rpc = {
    chain: "0x1",
    head,
    call: vi.fn(async (tx: any, block: any) => {
      const [account, start, size] = abi.decodeFunctionData("listOwnedNFTs", tx.data);
      expect(account).toBe(owner);
      expect(tx.from).toBe(owner);
      expect(tx.to).toBe(target);
      const end = start + size < total ? start + size : BigInt(total);
      const count = Math.max(0, Number(end - start));
      const items = Array.from({ length: count }, (_, i) => [
        large + start + BigInt(i),
        hash,
        1,
        "林".repeat(85) + "a",
        "🌱".repeat(32),
        true,
      ]);
      expect(block).toBeTruthy();
      return abi.encodeFunctionResult("listOwnedNFTs", [
        items,
        total,
        size > 0n && end < total,
        end,
      ]);
    }),
    send: vi.fn(async (method: string, params: any[]) => {
      if (method === "eth_chainId") return rpc.chain;
      if (method === "eth_getBlockByNumber") return { ...rpc.head };
      if (method === "eth_call") return rpc.call(params[0], params[1]);
      throw new Error("Unexpected RPC " + method);
    }),
    getNetwork: async () => ({ chainId: 1n }),
  };
  const reader = { interface: abi, target, runner: rpc };
  const gateway = createAccountReadGateway({}, reader, cache, owner);
  return { gateway, cache, rpc, reader };
}

const profile = [
  "Ada",
  0,
  ["", 0, false, 0, 0, 0],
  ["", false, 0, 0, 0, ""],
  [ZeroHash, ZeroAddress, 0, 0],
];
const version = [hash, ZeroHash, ZeroHash, 1, 0, 0, 5, owner, 123];
const family = "0x0000000000000000000000000000000000000003";
const erc721 = new Interface(["function ownerOf(uint256) view returns (address)"]);

describe("snapshot-bound Reader RPC", () => {
  it("reads 100 distinct story previews with one eth_call and reuses the page at the same block", async () => {
    const { rpc, reader, cache } = fixture();
    const gateway = createPersonReadGateway(reader, cache, owner);
    const ids = Array.from({ length: 100 }, (_, i) => String(i + 1));
    rpc.call.mockImplementation(async (tx, block) => {
      expect(block).toEqual({ blockHash: rpc.head.hash, requireCanonical: true });
      expect(tx.to).toBe(target);
      const [requested] = abi.decodeFunctionData("getStorySummaries", tx.data);
      expect(Array.from(requested, String)).toEqual(ids);
      const emptyRef = [[ZeroHash, ZeroAddress, 0, 0], ZeroHash, ZeroAddress, 0];
      return abi.encodeFunctionResult("getStorySummaries", [
        ids.map(() => [[ZeroHash, 0, 0, 0, false], emptyRef]),
      ]);
    });
    const load = () => gateway.getStoryPreviews([...ids, ids[0]], new Set());
    expect((await load()).size).toBe(100);
    expect((await load()).get("100")?.storyMetadata.totalRecords).toBe(0);
    expect(rpc.call).toHaveBeenCalledTimes(1);
    expect(rpc.send.mock.calls.some(([method]) => method === "eth_getCode")).toBe(false);
  });

  it("reads a cold wallet of 100 in exactly two eth_calls, with no hidden detail calls", async () => {
    const { rpc, gateway } = fixture();
    const result = await gateway.listNftsByOwner(owner, 0, 100);
    expect(rpc.call).toHaveBeenCalledTimes(2);
    expect(rpc.send.mock.calls.map(([m]) => m)).toEqual([
      "eth_chainId",
      "eth_getBlockByNumber",
      "eth_call",
      "eth_call",
      "eth_getBlockByNumber",
      "eth_chainId",
    ]);
    for (const [, block] of rpc.call.mock.calls)
      expect(block).toEqual({ blockHash: rpc.head.hash, requireCanonical: true });
    expect(result).toMatchObject({ totalCount: 100, nextOffset: 100, hasMore: false });
    expect(result.rows).toHaveLength(100);
    result.rows.forEach((row, i) =>
      expect(row).toEqual({
        tokenId: String(large + BigInt(i)),
        versionIndex: 1,
        personHash: hash,
        fullName: "林".repeat(85) + "a",
        nickname: "🌱".repeat(32),
        hasAvatar: true,
      }),
    );
    expect(await gateway.listNftsByOwner(owner, 0, 100)).toEqual(result);
    expect(rpc.call).toHaveBeenCalledTimes(2);
  });

  it.each([0, 1, 49, 50, 51, 99, 100, 101])(
    "respects the last ownership window of %i NFTs",
    async (total) => {
      const { rpc, gateway } = fixture(total);
      const page = await gateway.listNftsByOwner(owner, 0, 100);
      expect(page.rows).toHaveLength(Math.min(total, 100));
      expect(page.hasMore).toBe(total > 100);
      expect(rpc.call).toHaveBeenCalledTimes(total > 50 ? 2 : 1);
      for (const offset of [total, total + 1]) {
        await expect(gateway.listNftsByOwner(owner, offset, 100)).resolves.toMatchObject({
          rows: [],
          totalCount: total,
          nextOffset: total,
          hasMore: false,
        });
      }
    },
  );

  it("restarts all related contracts together and keeps their calldata caches separate", async () => {
    const { reader, rpc, cache } = fixture();
    const other = { getAddress: async () => owner, interface: abi } as any;
    const original = rpc.head.hash;
    const replacement = id("new canonical head");
    const seen: string[] = [];
    rpc.call.mockImplementation(async (tx, tag) => {
      expect(tx.from).toBe(owner);
      expect(tag).toEqual({ blockHash: rpc.head.hash, requireCanonical: true });
      seen.push(tx.to);
      if (tx.to === owner && rpc.head.hash === original) {
        rpc.head.hash = replacement;
        throw new Error("missing trie node");
      }
      return abi.encodeFunctionResult("ARCHIVE", [tx.to]);
    });
    const result = await createSnapshotReader(reader, cache, owner).run(async ({ call, callContract }) =>
      [await call("ARCHIVE"), await callContract(other, "ARCHIVE")],
    );
    expect(seen).toEqual([target, owner, target, owner]);
    expect(result).toEqual([target, owner]);
  });

  it("does not attach labels from a replacement block or a different viewer to old rows", async () => {
    const { rpc, reader, cache } = fixture();
    const cursor: ReadCursor = {};
    const source = createSnapshotReader(reader, cache, owner);
    const anchor = await source.run(async (snapshot) => snapshot.anchor, cursor);
    const enrich = vi.fn(async () => "labels");
    await expect(
      createSnapshotReader(reader, cache, ZeroAddress).run(enrich, anchor),
    ).rejects.toThrow("expired");
    rpc.head.hash = id("replacement");
    await expect(source.run(enrich, anchor)).rejects.toThrow("Reorganization");
    expect(enrich).not.toHaveBeenCalled();
  });

  it("keeps large ownership totals and token IDs exact", async () => {
    const { gateway } = fixture(large);
    const page = await gateway.listNftsByOwner(owner, 0, 1);
    expect(page.totalCount).toBe(String(large));
    expect(page.rows[0].tokenId).toBe(String(large));
  });

  it("preserves large version totals, token IDs and active and lifetime counts on short windows", async () => {
    const { rpc, reader, cache } = fixture();
    rpc.call.mockImplementation(async (tx) => {
      const { name } = abi.parseTransaction(tx)!;
      if (name === "getNFTProfiles") return abi.encodeFunctionResult(name, [[profile]]);
      if (name === "listVersionTokens")
        return abi.encodeFunctionResult(name, [
          [[large, owner, (1n << 192n) - 1n]],
          large,
          true,
          1,
        ]);
      return abi.encodeFunctionResult(name, [[[1, large, large, large, 0]], large, true, 1]);
    });
    const gateway = createPersonReadGateway(reader, cache);
    expect(await gateway.listVersionTokens(hash, 1, 0, 1)).toMatchObject({
      rows: [{ tokenId: String(large), hasAvatar: false, cumulativeEndorsementCount: (1n << 192n) - 1n }],
      totalCount: String(large),
    });
    expect(await gateway.listVersionEndorsements(hash, 0, 1)).toMatchObject({
      rows: [
        {
          endorsementCount: String(large),
          displayTokenId: String(large),
          tokenCount: String(large),
        },
      ],
      totalVersions: String(large),
    });
  });

  it("bounds a number-only fallback and restarts a page on hash changes", async () => {
    const { rpc, gateway } = fixture();
    const normal = rpc.call.getMockImplementation()!;
    rpc.call
      .mockRejectedValueOnce(Object.assign(new Error("blockHash unsupported"), { code: -32602 }))
      .mockImplementationOnce(async (tx, tag) => {
        rpc.head = { number: "0x10", hash: id("replacement") };
        return normal(tx, tag);
      });
    const cursor: ReadCursor = {};
    await gateway.listNftsByOwner(owner, 0, 50, cursor);
    expect(cursor.block?.hash).toBe(id("replacement"));
    expect(rpc.call.mock.calls.map(([, tag]) => tag)).toEqual([
      { blockHash: id("head"), requireCanonical: true },
      "0x10",
      "0x10",
    ]);
  });

  it("pins later pages through a transfer and recovers pruned state from a new head", async () => {
    const { rpc, gateway } = fixture();
    const cursor: ReadCursor = {};
    await gateway.listNftsByOwner(owner, 0, 50, cursor);
    const old = { ...rpc.head };
    const newer = { number: "0x11", hash: id("transfer") };
    rpc.head = newer;
    const send = rpc.send.getMockImplementation()!;
    rpc.send.mockImplementation(async (method, params) =>
      method === "eth_getBlockByNumber" && params[0] === old.number ? old : send(method, params),
    );
    await gateway.listNftsByOwner(owner, 50, 49, cursor);
    expect(rpc.call.mock.calls[1][1].blockHash).toBe(old.hash);
    rpc.call.mockRejectedValueOnce(new Error("missing trie node"));
    await gateway.listNftsByOwner(owner, 99, 1, cursor);
    expect(cursor.block).toEqual(newer);
    expect(rpc.call).toHaveBeenCalledTimes(4);
  });

  it("discards in-flight results on invalidation or chain switch", async () => {
    for (const switchChain of [false, true]) {
      const { rpc, gateway, cache } = fixture();
      const normal = rpc.call.getMockImplementation()!;
      rpc.call.mockImplementationOnce(async (tx, tag) => {
        if (switchChain) rpc.chain = "0x2";
        else cache.clear("batch:");
        return normal(tx, tag);
      });
      await expect(gateway.listNftsByOwner(owner, 0, 1)).rejects.toThrow(
        /invalidated|chain changed/,
      );
      rpc.chain = "0x1";
      await gateway.listNftsByOwner(owner, 0, 1);
      expect(rpc.call).toHaveBeenCalledTimes(2);
    }
  });

  it.each(["429 rate limited", "timed out"])(
    "bounds retries after %s and does not cache a failure",
    async (message) => {
      const { rpc, gateway } = fixture();
      rpc.call.mockRejectedValueOnce(new Error(message)).mockRejectedValueOnce(new Error(message));
      await expect(gateway.listNftsByOwner(owner, 0, 100)).rejects.toThrow(message);
      expect(rpc.call).toHaveBeenCalledTimes(2);
      await gateway.listNftsByOwner(owner, 0, 1);
      expect(rpc.call).toHaveBeenCalledTimes(3);
    },
  );

  it("keeps a nested RPC rate limit from splitting a required version batch", async () => {
    const { rpc, reader, cache } = fixture();
    const error = { code: "UNKNOWN_ERROR", info: { error: { code: 429 } } };
    rpc.call.mockRejectedValue(error);
    const gateway = createPersonReadGateway(reader, cache, owner);
    const targets = [1, 2, 3].map((v) => ({ h: hash, v }));
    await expect(gateway.readNodes(targets, () => true)).rejects.toBe(error);
    expect(rpc.call).toHaveBeenCalledTimes(2);
  });

  it("coalesces equal calldata and limits concurrent calls on slow nodes", async () => {
    const { rpc, reader, cache } = fixture();
    const normal = rpc.call.getMockImplementation()!;
    let active = 0,
      peak = 0;
    rpc.call.mockImplementation(async (tx, tag) => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return normal(tx, tag);
    });
    const { run } = createSnapshotReader(reader, cache, owner);
    await run(({ call }) =>
      Promise.all(Array.from({ length: 20 }, (_, i) => call("listOwnedNFTs", owner, i % 10, 1))),
    );
    expect(peak).toBe(4);
    expect(rpc.call).toHaveBeenCalledTimes(10);
  });

  describe("a request shared by two reads", () => {
    const gate = () => {
      let open!: () => void;
      const opened = new Promise<void>((resolve) => (open = resolve));
      return { open, opened };
    };
    const offset = (tx: any) => Number(abi.decodeFunctionData("listOwnedNFTs", tx.data)[1]);
    const row = ({ call }: Snapshot, start: number) => call("listOwnedNFTs", owner, start, 1);

    it.each([
      ["fails", false],
      ["fails inside a wrapped error", true],
    ])("is sent for the other read when the one that queued it %s", async (_, wrapped) => {
      const { rpc, reader, cache } = fixture();
      const normal = rpc.call.getMockImplementation()!;
      const [failure, slow, pinned, queued] = [gate(), gate(), gate(), gate()];
      rpc.call.mockImplementation(async (tx, tag) => {
        if (offset(tx) === 0) await failure.opened.then(() => Promise.reject(new Error("reverted")));
        if (offset(tx) < 5) await slow.opened;
        return normal(tx, tag);
      });
      const { run } = createSnapshotReader(reader, cache, owner);
      const anchor = await run(async (snapshot) => snapshot.anchor);
      const shared = (snapshot: Snapshot) =>
        snapshot.memo("shared", () =>
          row(snapshot, 5).catch((cause) => {
            throw wrapped ? Object.assign(new Error("Archive read failed"), { cause }) : cause;
          }),
        );
      const failing = run(async (snapshot) => {
        await pinned.opened;
        // Four requests are active at once. The others wait for a slot.
        const rows = [0, 1, 2, 3, 4].map((start) => row(snapshot, start));
        rows.push(shared(snapshot), row(snapshot, 6));
        queued.open();
        return Promise.all(rows);
      });
      // An anchored read cannot hide a lost request by starting over.
      const healthy = run(async (snapshot) => {
        pinned.open();
        await queued.opened;
        const result = shared(snapshot);
        failure.open();
        return result;
      }, anchor);
      const outcome = healthy.then(
        (page) => page.items[0].tokenId,
        (error) => error,
      );
      await expect(failing).rejects.toThrow("reverted");
      slow.open();
      expect(await outcome).toBe(large + 5n);
      // Only the failed read wanted the last request, so it is still dropped.
      expect(rpc.call.mock.calls.map(([tx]) => offset(tx))).toEqual([0, 1, 2, 3, 4, 5]);
    });

    it("is sent for the newer read when a cache reset ended the one that queued it", async () => {
      const { rpc, reader, cache } = fixture();
      const normal = rpc.call.getMockImplementation()!;
      const [slow, reset, full, queued] = [gate(), gate(), gate(), gate()];
      rpc.call.mockImplementation(async (tx, tag) => {
        if (offset(tx)) await slow.opened;
        return normal(tx, tag);
      });
      const { run } = createSnapshotReader(reader, cache, owner);
      const superseded = run(async (snapshot) => {
        cache.clear("batch:");
        reset.open();
        await full.opened;
        const result = row(snapshot, 0);
        queued.open();
        return result;
      }).catch((error) => error);
      await reset.opened;
      let attempts = 0;
      const rows = await run(async (snapshot) => {
        attempts++;
        const results = [1, 2, 3, 4].map((start) => row(snapshot, start));
        full.open();
        await queued.opened;
        results.push(row(snapshot, 0));
        slow.open();
        return Promise.all(results);
      });
      expect(rows[4].items[0].tokenId).toBe(large);
      expect(attempts).toBe(1);
      expect(await superseded).toBeInstanceOf(InvalidatedSnapshot);
    });
  });

  it("uses the same prefix sums on next and previous pages and reads only intersecting ranges", async () => {
    const { rpc, reader, cache } = fixture();
    const ranges: bigint[][] = [];
    let scans = 0;
    rpc.call.mockImplementation(async (tx) => {
      const { name, args } = abi.parseTransaction(tx)!;
      const encode = (values: any[]) => abi.encodeFunctionResult(name, values);
      if (name === "listVersionEndorsements") {
        ++scans;
        expect(tx.from).toBe(owner);
        expect(args.viewer).toBe(ZeroAddress);
        return args[1] === 0n
          ? encode([[[1, 1, 4, 3, 0], [2, 0, 0, 0, 0]], 3, true, 2])
          : encode([[[3, 0, 5, 2, 0]], 3, false, 3]);
      }
      if (name === "listVersionTokens") {
        const [, v, start, size] = args;
        ranges.push([v, start, size]);
        const ids = v === 1n ? [1, 2, 4] : [3, 5];
        const page = ids.slice(Number(start), Number(start + size));
        return encode([
          page.map((tokenId) => [tokenId, owner, large]),
          ids.length,
          start + size < ids.length,
          start + size,
        ]);
      }
      if (name === "getNFTProfiles") throw new Error("unavailable");
      throw new Error("Unexpected " + name);
    });
    const gateway = createPersonReadGateway(reader, cache, owner);
    const cursor = {};
    for (const [offset, expected] of [
      [0, ["1", "2"]],
      [2, ["4", "3"]],
      [4, ["5"]],
      [2, ["4", "3"]],
    ] as const) {
      const page = await gateway.listPersonNfts(hash, offset, 2, cursor);
      expect(page.rows.map((r) => r.tokenId)).toEqual(expected);
      expect(page.rows[0]).toMatchObject({
        profileUnavailable: true,
        cumulativeEndorsementCount: large,
      });
      expect(page.totalCount).toBe(5);
    }
    expect(scans).toBe(2);
    expect(ranges).toEqual([
      [1n, 0n, 2n],
      [1n, 2n, 1n],
      [3n, 0n, 1n],
      [3n, 1n, 1n],
    ]);
  });

  const archiveReads = ["listStoryRecords", "eth_getCode"];
  it.each(archiveReads)("restarts the full story if %s loses the last block", async (failure) => {
    const { reader, cache, rpc } = fixture();
    const gateway = createPersonReadGateway(reader, cache, owner);
    const replacement = id("new archive");
    const { head } = rpc;
    const reads: string[] = [];
    const payloads = new Map<string, string>();
    const addressAt = (index: number) => "0x" + (index + 11).toString(16).padStart(40, "0");
    const ref = (index: number) => {
      const pointer = addressAt(index);
      const text = head.hash === replacement ? "new" : "old";
      const bytes = encodeStoryRecord({
        title: text,
        content: text + index,
        recordType: 1,
        attachmentURI: "",
      });
      payloads.set(pointer, concat(["0x00", bytes]));
      return [[keccak256(bytes), pointer, bytes.length, 1], STORY_ENVELOPE_SCHEMA_ID, owner, 42];
    };
    const send = rpc.send.getMockImplementation()!;
    let active = 0,
      peak = 0;
    rpc.send.mockImplementation(async (method, params) => {
      if (method !== "eth_getCode") return send(method, params);
      expect(params[1]).toEqual({ blockHash: head.hash, requireCanonical: true });
      if (failure === method && params[0].toLowerCase() === addressAt(5) && head.hash !== replacement) {
        head.hash = replacement;
        throw new Error("missing trie node");
      }
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      --active;
      return payloads.get(params[0].toLowerCase())!;
    });
    rpc.call.mockImplementation(async (tx, block) => {
      expect(block.blockHash).toBe(head.hash);
      if (tx.to === family) return erc721.encodeFunctionResult("ownerOf", [owner]);
      const { name, args } = abi.parseTransaction(tx)!;
      const encode = (values: unknown[]) => abi.encodeFunctionResult(name, values);
      if (name === "getStorySummaries") {
        reads.push("state");
        return encode([[[[ZeroHash, 6, 123, 42, head.hash === replacement], ref(0)]]]);
      }
      if (name === "ARCHIVE") return encode([target]);
      if (name === "DEEP_FAMILY") return encode([family]);
      if (name === "getNFTDetails") return encode([version, profile, 0]);
      if (name !== "listStoryRecords") throw new Error(name);
      const start = Number(args[1]);
      reads.push("page" + start);
      if (failure === name && start === 5 && head.hash !== replacement) {
        head.hash = replacement;
        throw new Error("missing trie node");
      }
      return encode([
        Array.from({ length: start === 1 ? 4 : 1 }, (_, i) => ref(start + i)),
        6,
        start === 1,
        start === 1 ? 5 : 6,
      ]);
    });
    const { story } = await gateway.getTokenDetail("1");
    expect(story!.metadata.isSealed).toBe(true);
    expect(story!.records.map((row) => row.content)).toEqual([
      "new0",
      "new1",
      "new2",
      "new3",
      "new4",
      "new5",
    ]);
    expect(reads).toEqual(["state", "page1", "page5", "state", "page1", "page5"]);
    expect(peak).toBe(4);
  });

  it("asks for the chain, the network and the block in one round trip before any data", async () => {
    const { rpc, gateway } = fixture();
    const send = rpc.send.getMockImplementation()!;
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const getNetwork = vi.spyOn(rpc, "getNetwork");
    rpc.send.mockImplementation(async (method, params) => {
      await answered;
      return send(method, params);
    });
    const page = gateway.listNftsByOwner(owner, 0, 1);
    await vi.waitFor(() => expect(rpc.send).toHaveBeenCalledTimes(2));
    expect(rpc.send.mock.calls.map(([method]) => method)).toEqual([
      "eth_chainId",
      "eth_getBlockByNumber",
    ]);
    expect(getNetwork).toHaveBeenCalledOnce();
    expect(rpc.call).not.toHaveBeenCalled();
    answer();
    expect((await page).rows).toHaveLength(1);
  });

  it("rejects a different configured network before requesting data", async () => {
    const { rpc, gateway } = fixture();
    rpc.chain = toQuantity(2);
    await expect(gateway.listNftsByOwner(ZeroAddress, 0, 50)).rejects.toThrow(/chain changed/);
    expect(rpc.call).not.toHaveBeenCalled();
  });
});

describe("person queries at one verified block", () => {
  it("does not let a TTL hit replace a newer pin, owner or archive state", async () => {
    const { rpc, reader, cache } = fixture();
    const gateway = createPersonReadGateway(reader, cache, owner);
    const detail = () => gateway.getVersionDetails(hash, 1, { ttlMs: 300_000 });
    const story = () => gateway.getStoryMetadata("7", { ttlMs: 300_000 });
    let pin = 7;
    rpc.call.mockImplementation(async (tx, tag) => {
      expect(tag).toEqual({ blockHash: rpc.head.hash, requireCanonical: true });
      if (tx.to === family) {
        expect(erc721.decodeFunctionData("ownerOf", tx.data)[0]).toBe(BigInt(pin));
        return erc721.encodeFunctionResult("ownerOf", [pin === 7 ? owner : target]);
      }
      expect(tx.to).toBe(target);
      const { name, args } = abi.parseTransaction(tx)!;
      const encode = (values: unknown[]) => abi.encodeFunctionResult(name, values);
      if (name === "getVersionDetails") {
        expect(args.viewer).toBe(owner);
        return encode([version, 9, 3, pin]);
      }
      if (name === "DEEP_FAMILY") return encode([family]);
      if (name === "getNFTDetails") {
        expect(args[0]).toBe(BigInt(pin));
        return encode([version, profile, 1]);
      }
      if (name === "getStorySummaries")
        return encode([[[[ZeroHash, 0, 0, pin, false], [[ZeroHash, ZeroAddress, 0, 0], ZeroHash, ZeroAddress, 0]]]]);
      throw new Error(name);
    });
    expect((await detail()).displayTokenId).toBe("7");
    expect((await story()).lastUpdateTime).toBe(7);
    expect((await gateway.getNodeDetail(hash, 1)).node.owner).toBe(owner);
    pin = 9;
    rpc.head.hash = id("new head");
    rpc.head.number = "0x11";
    expect((await detail()).displayTokenId).toBe("9");
    expect((await story()).lastUpdateTime).toBe(9);
    rpc.send.mockClear();
    const result = await gateway.getNodeDetail(hash, 1);
    expect(result.warning).toBeUndefined();
    expect(result.node).toMatchObject({
      latestTokenId: "9",
      tokenId: "9",
      pinnedTokenId: "9",
      owner: target,
      storyMetadata: { lastUpdateTime: 9 },
      storyRecords: [],
    });
    expect(rpc.send.mock.calls.filter(([name]) => name === "eth_getBlockByNumber")).toHaveLength(2);
  });

  it("keeps readable token details when the archive or owner lookup fails", async () => {
    const { rpc, reader, cache } = fixture();
    const gateway = createPersonReadGateway(reader, cache, owner);
    let archiveFailed = true;
    let ownerFailed = false;
    rpc.call.mockImplementation(async (tx) => {
      if (tx.to === family) {
        if (ownerFailed) throw new Error("owner unavailable");
        return erc721.encodeFunctionResult("ownerOf", [owner]);
      }
      const { name } = abi.parseTransaction(tx)!;
      const encode = (values: unknown[]) => abi.encodeFunctionResult(name, values);
      if (name === "DEEP_FAMILY") return encode([family]);
      if (name === "getNFTDetails") return encode([version, profile, 0]);
      if (name === "getStorySummaries") {
        if (archiveFailed) throw new Error("archive unavailable");
        return encode([[[[ZeroHash, 0, 0, 1, false], [[ZeroHash, ZeroAddress, 0, 0], ZeroHash, ZeroAddress, 0]]]]);
      }
      throw new Error(name);
    });

    const archivePartial = await gateway.getTokenDetail("7");
    expect(archivePartial).toMatchObject({
      node: { nickname: "Ada", owner },
      warning: expect.any(Error),
    });
    expect(archivePartial.story).toBeUndefined();

    archiveFailed = false;
    ownerFailed = true;
    rpc.head.hash = id("new owner block");
    const ownerPartial = await gateway.getTokenDetail("7");
    expect(ownerPartial).toMatchObject({
      node: { nickname: "Ada", owner: undefined },
      warning: expect.any(Error),
    });
    expect(ownerPartial.story).toBeDefined();
  });

  it("keeps page positions and working versions when one token range fails", async () => {
    const { rpc, reader, cache } = fixture();
    const gateway = createPersonReadGateway(reader, cache, owner);
    let unavailable = true;
    rpc.call.mockImplementation(async (tx) => {
      const { name, args } = abi.parseTransaction(tx)!;
      const encode = (values: unknown[]) => abi.encodeFunctionResult(name, values);
      if (name === "listVersionEndorsements")
        return encode([[1, 2, 3].map((i) => [i, 1, i, 1, 0]), 3, false, 3]);
      if (name === "listVersionTokens") {
        if (unavailable && args[1] === 2n) throw new Error("bad range");
        return encode([[[args[1], owner, 0]], 1, false, 1]);
      }
      if (name === "getNFTProfiles") return encode([args[0].map(() => profile)]);
      throw new Error(name);
    });
    const page = () => gateway.listPersonNfts(hash, 0, 3);
    expect(await page()).toMatchObject({
      totalCount: 3,
      nextOffset: 3,
      hasMore: false,
      rows: [
        { tokenId: "1", core: { nickname: "Ada" } },
        { unavailableAt: 1, versionIndex: 2 },
        { tokenId: "3", core: { nickname: "Ada" } },
      ],
    });
    unavailable = false;
    expect((await page()).rows.map((row) => row.tokenId)).toEqual(["1", "2", "3"]);
  });

  it("restarts the entire person page if a token range loses its block", async () => {
    const { rpc, reader, cache } = fixture();
    const gateway = createPersonReadGateway(reader, cache, owner);
    let scans = 0;
    rpc.call.mockImplementation(async (tx) => {
      const { name } = abi.parseTransaction(tx)!;
      const encode = (values: unknown[]) => abi.encodeFunctionResult(name, values);
      if (name === "listVersionEndorsements") {
        scans++;
        return encode([[[1, 0, scans, 1, 0]], 1, false, 1]);
      }
      if (name === "listVersionTokens") {
        if (scans === 1) {
          rpc.head.hash = id("new");
          throw new Error("missing trie node");
        }
        return encode([[[2, owner, 0]], 1, false, 1]);
      }
      return encode([[profile]]);
    });
    const page = await gateway.listPersonNfts(hash, 0, 1);
    expect(page.rows[0].tokenId).toBe("2");
    expect(scans).toBe(2);
  });

  it("loads every version beyond page 20 without silently truncating", async () => {
    const { rpc, reader, cache } = fixture();
    const gateway = createPersonReadGateway(reader, cache, owner);
    const total = 2001;
    rpc.call.mockImplementation(async (tx) => {
      const { name, args } = abi.parseTransaction(tx)!;
      const first = Number(args[1]);
      const end = Math.min(total, first + Number(args[2]));
      const items = Array.from({ length: end - first }, (_, i) => [
        first + i + 1,
        owner,
        1,
        2,
        large,
      ]);
      return abi.encodeFunctionResult(name, [items, total, end < total, end]);
    });
    const result = await gateway.listVersionOptions(hash);
    expect(result.versions).toHaveLength(total);
    expect(result.versions[total - 1]).toMatchObject({
      versionIndex: total,
      isMinted: true,
      latestTokenId: String(large),
    });
    expect(rpc.call).toHaveBeenCalledTimes(21);
  });
});
