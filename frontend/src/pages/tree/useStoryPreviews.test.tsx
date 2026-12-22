// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { Interface, ZeroAddress, ZeroHash, id, toQuantity } from "ethers";
import { describe, expect, it, vi } from "vitest";
import Reader from "../../abi/DeepFamilyReader.json";
import { QueryCache } from "../../shared/cache/QueryCache";
import { createPersonReadGateway } from "../../shared/clients/personReadGateway";
import { createSnapshotReader } from "../../shared/clients/readSnapshot";
import type { NodeData } from "../../shared/model";
import { useStoryPreviews } from "./useStoryPreviews";

const tree = vi.hoisted(() => ({ graph: {}, access: {} }));
vi.mock("../../domains/tree", () => ({
  useTreeGraphData: () => tree.graph,
  useTreeNodeAccess: () => tree.access,
}));

const abi = new Interface(Reader.abi);
const hashAt = (height: number) => id("block " + height);
const people = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: "p" + i,
    personHash: "p" + i,
    versionIndex: 1,
    tokenId: String(i + 1),
  })) as NodeData[];

/** The graph was read at block 20. Every story count names the block it was read at. */
async function setup({ keptBlocks = Infinity } = {}) {
  const chain = { height: 20, reads: [] as number[], onRead: () => {} };
  const runner = {
    getNetwork: async () => ({ chainId: 1n }),
    send: async (method: string, params: any[]) => {
      if (method === "eth_chainId") return "0x1";
      if (method === "eth_getBlockByNumber") {
        const height = params[0] === "latest" ? chain.height : Number(params[0]);
        return { number: toQuantity(height), hash: hashAt(height) };
      }
      let height = chain.height;
      while (hashAt(height) !== params[1].blockHash) height--;
      chain.reads.push(height);
      chain.onRead();
      if (chain.height - height > keptBlocks) throw new Error("missing trie node");
      const [ids] = abi.decodeFunctionData("getStorySummaries", params[0].data);
      const noRecord = [[ZeroHash, ZeroAddress, 0, 0], ZeroHash, ZeroAddress, 0];
      return abi.encodeFunctionResult("getStorySummaries", [
        ids.map(() => [[ZeroHash, height, 0, 0, false], noRecord]),
      ]);
    },
  };
  const reader = { interface: abi, target: ZeroAddress, runner };
  const cache = new QueryCache();
  const readGraph = async () => {
    const graphAnchor = await createSnapshotReader(reader, cache).run(async ({ anchor }) => anchor);
    tree.graph = { rootExists: true, reachableNodeIds: [], graphAnchor };
  };
  await readGraph();
  tree.access = { getStoryPreviews: createPersonReadGateway(reader, cache).getStoryPreviews };
  const mount = async (nodes: NodeData[]) => {
    const { result, rerender } = renderHook((nodes) => useStoryPreviews(nodes, nodes), {
      initialProps: nodes,
    });
    const settled = async (nodes: NodeData[]) => {
      await waitFor(() => expect(result.current.pending).toBe(false));
      return {
        counts: nodes.map((node) => result.current.attach(node).storyMetadata?.totalRecords),
        incomplete: result.current.incomplete,
      };
    };
    return {
      first: await settled(nodes),
      show: (next: NodeData[]) => {
        rerender(next);
        return settled(next);
      },
      result,
      rerender,
    };
  };
  return { cache, chain, mount, readGraph };
}

describe("useStoryPreviews", () => {
  it("reads at the graph's block while that block is available", async () => {
    const { chain, mount } = await setup();
    chain.height = 25;
    const { first, show } = await mount(people(2));
    expect(first).toEqual({ counts: [20, 20], incomplete: false });
    expect(await show(people(3))).toEqual({ counts: [20, 20, 20], incomplete: false });
  });

  // A mint, a new pin and a saved story record all reset the shared reads. Only some of
  // them rebuild the graph, so the page can open with an anchor that has already ended.
  it("reads the latest stories after a confirmed write reset the graph's block", async () => {
    const { cache, chain, mount } = await setup();
    cache.clear("batch:");
    chain.height = 21;
    const { first, show } = await mount(people(2));
    expect(first).toEqual({ counts: [21, 21], incomplete: false });
    chain.height = 22;
    expect(await show(people(3))).toEqual({ counts: [21, 21, 21], incomplete: false });
  });

  it("moves on once when the node no longer keeps the graph's block", async () => {
    const { chain, mount } = await setup({ keptBlocks: 5 });
    const { first, show } = await mount(people(1));
    expect(first).toEqual({ counts: [20], incomplete: false });
    chain.height = 26;
    expect(await show(people(2))).toEqual({ counts: [20, 26], incomplete: false });
    expect(await show(people(3))).toEqual({ counts: [20, 26, 26], incomplete: false });
    expect(chain.reads).toEqual([20, 20, 26, 26]);
  });

  it("keeps the stories read for a saved tree when the current tree replaces it", async () => {
    const { chain, mount, readGraph } = await setup();
    tree.graph = { rootExists: true, reachableNodeIds: [] };
    const { first, show, result, rerender } = await mount(people(2));
    expect(first).toEqual({ counts: [20, 20], incomplete: false });
    chain.height = 21;
    await readGraph();
    chain.reads = [];
    const next = people(3);
    rerender(next);
    // The cards already on the page keep their stories while the new person is read.
    expect(result.current.pending).toBe(true);
    expect(result.current.attach(next[1]).storyMetadata?.totalRecords).toBe(20);
    expect(await show(next)).toEqual({ counts: [20, 20, 21], incomplete: false });
    expect(chain.reads).toEqual([21]);
    // A refresh is asked for new stories, so nothing is kept from the tree before it.
    chain.height = 22;
    await readGraph();
    expect(await show(people(3))).toEqual({ counts: [22, 22, 22], incomplete: false });
  });

  it.each([
    [1, { counts: [21], incomplete: false }],
    [2, { counts: [undefined], incomplete: true }],
  ])(
    "starts over at most once when receipts arrive during the read (%i)",
    async (resets, expected) => {
      const { cache, chain, mount } = await setup();
      chain.onRead = () => {
        if (chain.reads.length > resets) return;
        cache.clear("batch:");
        chain.height++;
      };
      expect((await mount(people(1))).first).toEqual(expected);
    },
  );
});
