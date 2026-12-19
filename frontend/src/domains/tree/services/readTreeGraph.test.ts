import { Interface, ZeroHash, id } from "ethers";
import { describe, expect, it, vi } from "vitest";
import Reader from "../../../abi/DeepFamilyReader.json";
import { QueryCache } from "../../../shared/cache/QueryCache";
import { makeNodeId } from "../../../shared/model";
import { createTreeSnapshotReader } from "../api/treeReadGateway";
import { readTreeGraph } from "./readTreeGraph";

describe("tree read consistency", () => {
  it("repeats trust, traversal and enrichment together if the final block changes", async () => {
    const abi = new Interface(Reader.abi);
    const owner = "0x0000000000000000000000000000000000000001";
    const nextOwner = "0x0000000000000000000000000000000000000002";
    const root = id("root");
    const oldChild = id("old child");
    const newChild = id("new child");
    const first = id("first branch");
    const second = id("second branch");
    let hash = first;
    const reads = new Map<string, string[]>([
      [first, []],
      [second, []],
    ]);
    const rpc = {
      getNetwork: async () => ({ chainId: 1n }),
      send: vi.fn(async (method: string, params: any[]) => {
        if (method === "eth_chainId") return "0x1";
        if (method === "eth_getBlockByNumber") return { number: "0x2", hash };
        const [tx, selector] = params;
        expect(selector).toEqual({ blockHash: hash, requireCanonical: true });
        const { name, args } = abi.parseTransaction(tx)!;
        reads.get(hash)!.push(name);
        const encode = (values: unknown[]) => abi.encodeFunctionResult(name, values);
        const source = hash === first ? owner : nextOwner;
        const child = hash === first ? oldChild : newChild;
        const version = (key: string) => [key, ZeroHash, ZeroHash, 1, 0, 0, 3, source, 123];
        if (name === "getVersionDetails") return encode([version(root), 0, 0, 0]);
        if (name === "listTrustedEndorsers") return encode([[source], 1, false, 1]);
        if (name === "isVersionEndorsedByAny") {
          expect(Array.from(args[2])).toEqual([source]);
          return encode([true]);
        }
        if (name === "listChildren")
          return args[0] === root
            ? encode([[child], [1], 1, false, 1])
            : encode([[], [], 0, false, 0]);
        if (name === "listPersonVersions") return encode([[], 1, false, 0]);
        if (name === "getVersionDetailsBatch") {
          expect(args[1]).toBe(owner);
          expect(args[0].map((v: any) => v.personHash)).toEqual([root, child]);
          const result = encode([
            [
              [true, 3, 0, 0, 0],
              [true, 3, 0, 0, 0],
            ],
            [version(root), version(child)],
          ]);
          hash = second;
          return result;
        }
        throw new Error(name);
      }),
    };
    const run = createTreeSnapshotReader(
      { interface: abi, target: nextOwner, runner: rpc },
      new QueryCache(),
      owner,
    );
    const graph = await run((api) =>
      readTreeGraph(api, {
        rootId: makeNodeId(root, 1),
        provider: rpc,
        childrenMode: "strict",
        strictIncludeUnversionedChildren: false,
        trustedSourceFilterEnabled: true,
        hardNodeLimit: 100,
        traversal: "dfs",
        childrenPageLimit: 100,
        checkAbort: vi.fn(),
        onProgress: vi.fn(),
      }),
    );
    expect(graph.status).toBe("ready");
    if (graph.status !== "ready") throw new Error(graph.status);
    expect(graph.visitedIds).toEqual([makeNodeId(root, 1), makeNodeId(newChild, 1)]);
    expect(graph.data[makeNodeId(oldChild, 1)]).toBeUndefined();
    expect(graph.data[makeNodeId(root, 1)].addedBy).toBe(nextOwner);
    expect(reads.get(first)).toEqual(reads.get(second));
    expect(reads.get(second)).toContain("listTrustedEndorsers");
  });
});
