// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Interface, ZeroAddress, ZeroHash, id, toQuantity } from "ethers";
import Reader from "../../../abi/DeepFamilyReader.json";
import { QueryCache } from "../../../shared/cache/QueryCache";
import { createTreeSnapshotReader } from "../api/treeReadGateway";
import { useTreeGraphState } from "./useTreeGraphState";

vi.mock("../../../shared/config/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/config/env")>()),
  isIndexedDbCacheEnabled: () => true,
}));

const abi = new Interface(Reader.abi);
const [root, first, second, mother] = ["root", "first child", "second child", "mother"].map(id);
const nodeId = (hash: string) => `${hash}-v-1`;
const source = "0x00000000000000000000000000000000000000aa";
const t = (key: string) => key;
const push = () => {};

/** A root with children, whose mother is named without a version. Each endorsement count
 * names the block it was read at. */
function createChain() {
  let gate = Promise.resolve();
  const chain = {
    height: 20,
    children: [first],
    sources: [] as string[],
    endorsed: [root, first],
    failure: undefined as Error | undefined,
    delay: 0,
    release: () => {},
    hold: () => {
      gate = new Promise((resolve) => (chain.release = resolve));
    },
  };
  const runner = {
    getNetwork: async () => ({ chainId: 1n }),
    send: async (method: string, params: any[]) => {
      if (method === "eth_chainId") return "0x1";
      if (method === "eth_getBlockByNumber")
        return { number: toQuantity(chain.height), hash: id("block " + chain.height) };
      await gate;
      if (chain.delay) await new Promise((resolve) => setTimeout(resolve, chain.delay));
      if (chain.failure) throw chain.failure;
      const { name, args } = abi.parseTransaction(params[0])!;
      const row = (hash: string) => {
        const [father, itsMother, version] =
          hash === root ? [ZeroHash, ZeroHash, 0] : [root, mother, 1];
        return [hash, father, itsMother, 1, version, 0, chain.height, source, 1];
      };
      const page = (rows: unknown[]) => [rows, rows.length, false, rows.length];
      const answers: Record<string, () => unknown[]> = {
        getVersionDetails: () => [row(args[0]), 0, 0, 0],
        listPersonVersions: () => [[], 1, false, 0],
        listChildren: () => page(args[0] === root ? chain.children.map((hash) => [hash, 1]) : []),
        listVersionEndorsements: () =>
          page([
            [1, 3, 0, 0, 0],
            [2, 5, 0, 0, 0],
          ]),
        listTrustedEndorsers: () => page(chain.sources),
        isVersionEndorsedByAny: () => [chain.endorsed.includes(args[0])],
        getVersionDetailsBatch: () => {
          const hashes = Array.from(args[0], ([hash]: any) => hash as string);
          return [hashes.map(() => [true, chain.height, 0, 0, 0]), hashes.map(row)];
        },
      };
      return abi.encodeFunctionResult(name, answers[name]());
    },
  };
  return { chain, reader: { runner, interface: abi, target: ZeroAddress } };
}

/** Opens the page anew: memory is empty, and only IndexedDB is left from earlier visits. */
function openPage({ reader }: ReturnType<typeof createChain>, changed: object = {}) {
  cleanup();
  const cache = new QueryCache();
  const options = {
    rootId: nodeId(root),
    rootHash: root,
    rootVersionIndex: 1,
    provider: reader.runner,
    contract: reader,
    api: { withTreeSnapshot: createTreeSnapshotReader(reader, cache) },
    queryCacheRef: { current: cache },
    storageNS: "saved-tree",
    traversal: "dfs" as const,
    childrenMode: "strict" as const,
    strictIncludeUnversionedChildren: false,
    trustedSourceFilterEnabled: true,
    childrenPageLimit: 100,
    t,
    push,
    ...changed,
  };
  const states: unknown[] = [];
  const view = renderHook(
    (refreshTick: number) => {
      const tree = useTreeGraphState({ ...options, refreshTick });
      const state = {
        shown: tree.rootExists,
        people: tree.reachableNodeIds.length,
        children: tree.edgesStrict[nodeId(root)]?.childIds.length,
        readAt: Object.values(tree.nodesData).map((node) => node.endorsementCount),
        spouses: [...tree.spouseVersionResolution.values()],
        counted: tree.progress?.created,
        block: tree.graphAnchor?.block?.number,
      };
      if (JSON.stringify(state) !== JSON.stringify(states[states.length - 1])) states.push(state);
      return tree;
    },
    { initialProps: 1 },
  );
  return {
    ...view,
    states,
    settled: () => waitFor(() => expect(view.result.current.settled).toBe(true)),
    hydrated: () => waitFor(() => expect(view.result.current.idbHydrated).toBe(true)),
  };
}

const saving = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));

describe("a tree saved on an earlier visit", () => {
  let family: ReturnType<typeof createChain>;
  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    family = createChain();
  });
  afterEach(cleanup);

  async function visitOnce() {
    await openPage(family).settled();
    await saving();
  }

  it("is shown at once and later replaced as a whole", async () => {
    await visitOnce();
    const { chain } = family;
    chain.height = 25;
    chain.children = [first, second];
    chain.endorsed.push(second);
    // Slow enough for the build to report how many people it has found so far.
    chain.delay = 70;
    chain.hold();
    const { result, states, settled } = openPage(family);
    await waitFor(() => expect(result.current.rootExists).toBe(true));
    expect(result.current).toMatchObject({ loading: true, settled: false });
    expect(result.current.graphAnchor).toBeUndefined();
    chain.release();
    await settled();
    const nothing = { shown: false, people: 0, readAt: [], spouses: [] };
    const saved = {
      shown: true,
      people: 2,
      children: 1,
      readAt: [20, 20, 20],
      spouses: [2],
      counted: 2,
    };
    const current = {
      shown: true,
      people: 3,
      children: 2,
      readAt: [25, 25, 25, 25],
      spouses: [2],
      counted: 3,
      block: "0x19",
    };
    expect(states).toEqual([nothing, saved, current]);
  });

  it.each([
    ["root", { rootId: nodeId(first), rootHash: first }],
    ["children mode", { childrenMode: "union" }],
    ["unversioned children option", { strictIncludeUnversionedChildren: true }],
    ["recommended-source filter", { trustedSourceFilterEnabled: false }],
    ["storage scope", { storageNS: "another-network" }],
  ])("is not shown for another %s", async (_, changed) => {
    await visitOnce();
    family.chain.hold();
    const { result, hydrated, settled } = openPage(family, changed);
    await hydrated();
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.rootExists).toBe(false);
    expect(result.current.nodesData).toEqual({});
    family.chain.release();
    await settled();
    expect(result.current.rootExists).toBe(true);
  });

  it("shows only what the recommended-source filter had left visible", async () => {
    family.chain.sources = [source];
    family.chain.children = [first, second];
    await visitOnce();
    family.chain.hold();
    const { result } = openPage(family);
    await waitFor(() => expect(result.current.rootExists).toBe(true));
    expect(result.current.trustedFilterActive).toBe(true);
    expect(result.current.reachableNodeIds).toEqual([root, first].map(nodeId));
    family.chain.release();
  });

  it("stays with its counters while the current tree cannot be read", async () => {
    await visitOnce();
    family.chain.failure = new Error("429 rate limited");
    for (let visit = 0; visit < 2; visit++) {
      const { result, settled } = openPage(family);
      await settled();
      expect(result.current).toMatchObject({
        rootExists: true,
        loading: false,
        contractMessage: "familyTree.status.rateLimited",
        progress: { created: 2, depth: 2 },
      });
      expect(result.current.nodesData[nodeId(first)].endorsementCount).toBe(20);
      await saving();
    }
  });

  it.each([
    ["no longer exists", { failure: new Error("InvalidVersionIndex()") }],
    ["is hidden by the recommended sources", { sources: [source], endorsed: [first] }],
  ])("is removed when its root %s", async (_, change) => {
    await visitOnce();
    Object.assign(family.chain, change);
    const { result, settled } = openPage(family);
    await settled();
    expect(result.current.rootExists).toBe(false);
    await saving();
    family.chain.hold();
    const next = openPage(family);
    await next.hydrated();
    expect(next.states).toHaveLength(1);
  });

  it("keeps the branches that a receipt removed while the refresh runs or after it fails", async () => {
    const { result, rerender, settled } = openPage(family);
    await settled();
    await saving();
    family.chain.height++;
    family.chain.failure = new Error("Failed to fetch");
    family.chain.hold();
    act(() => result.current.setEdgesStrict({}));
    rerender(2);
    await saving();
    family.chain.release();
    await waitFor(() =>
      expect(result.current.contractMessage).toBe("familyTree.status.networkError"),
    );
    await saving();
    family.chain.hold();
    const next = openPage(family);
    await waitFor(() => expect(next.result.current.rootExists).toBe(true));
    expect(next.result.current.edgesStrict[nodeId(root)].childIds).toEqual([nodeId(first)]);
  });

  it("includes what changed on the page after the tree was read", async () => {
    const { result, settled } = openPage(family);
    await settled();
    act(() =>
      result.current.setNodesData((nodes) => ({
        ...nodes,
        [nodeId(first)]: { ...nodes[nodeId(first)], fullName: "Minted here" },
      })),
    );
    await saving();
    family.chain.hold();
    const next = openPage(family);
    await waitFor(() =>
      expect(next.result.current.nodesData[nodeId(first)]?.fullName).toBe("Minted here"),
    );
  });
});
