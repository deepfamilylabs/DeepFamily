import { createChainContract } from "@deepfamily/chain-client";
import { checkResultErrors, Interface, ZeroAddress, type Contract } from "ethers";
import type { QueryCache } from "../cache/QueryCache";

// The NFT lives on the family contract bound to this Reader.
const erc721 = new Interface(["function ownerOf(uint256) view returns (address)"]);

type Block = { number: string; hash: string };
export type ReadCursor = { block?: Block; epoch?: object; scope?: string; fixed?: boolean };
export type Snapshot = {
  /** Viewer for Reader pin queries, also part of the snapshot's cache scope. */
  viewer: string;
  call: (method: string, ...args: unknown[]) => Promise<any>;
  /** Read a related contract using this same RPC, block, caller and request budget. */
  callContract: (target: Contract, method: string, ...args: unknown[]) => Promise<any>;
  memo: <T>(key: string, load: () => Promise<T>) => Promise<T>;
  blockTag?: string;
  getCode: (address: string, blockTag?: string | number) => Promise<string>;
  /** Read the ERC-721 owner from the family contract bound to this Reader. */
  ownerOf: (tokenId: string | number | bigint) => Promise<string>;
  /** A supplementary label may only describe rows from this exact block. */
  anchor?: ReadCursor;
};

export { chainUint, safeIndex } from "../model/chainUint";

class LostSnapshot extends Error {}

/** One read stopped. Its block may be fine, so reads sharing its requests can continue. */
class StoppedRead extends LostSnapshot {}

/** A confirmed write or cache reset superseded this read, even if its block is canonical. */
export class InvalidatedSnapshot extends StoppedRead {}

const numberOnly = new WeakSet<object>();
const MAX_ACTIVE = 4;
const MAX_FAILURES = 12;

function errorText(error: any) {
  return String(error?.info?.error?.message ?? error?.error?.message ?? error?.message ?? "");
}

function unsupportedHash(error: any) {
  return (
    error?.code === -32602 ||
    error?.error?.code === -32602 ||
    error?.info?.error?.code === -32602 ||
    /cannot unmarshal object|invalid block (tag|parameter)|blockHash.*(unsupported|not supported)|EIP-1898/i.test(
      errorText(error),
    )
  );
}

function hasCause(error: unknown, matches: (error: unknown) => boolean) {
  // Archive reads wrap provider errors in ProtocolError with the original cause.
  for (let depth = 0; depth < 8 && error != null; depth++) {
    if (matches(error)) return true;
    if (typeof error !== "object" || !("cause" in error)) break;
    error = error.cause;
  }
  return false;
}

export function lostBlock(error: unknown) {
  return hasCause(
    error,
    (cause) =>
      cause instanceof LostSnapshot ||
      /not canonical|non.canonical|missing trie node|historical state|state (is )?unavailable|pruned|unknown block|block not found|header not found/i.test(
        errorText(cause),
      ),
  );
}

export function isRpcRateLimit(error: any) {
  return [error, error?.info?.error, error?.error, error?.cause].some(
    (item) =>
      item?.code === -32005 ||
      item?.code === 429 ||
      /too\s*many\s*requests|daily\s*request\s*count\s*exceeded|rate[-\s]?limit|\b429\b/i.test(
        item?.message || item?.shortMessage || "",
      ),
  );
}

function transient(error: any) {
  return (
    error?.code === "TIMEOUT" ||
    isRpcRateLimit(error) ||
    /timeout|timed out|503/i.test(errorText(error))
  );
}

/** Limit actual work even when several independent ranges fan out at once. */
function queue() {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>) => {
    if (active >= MAX_ACTIVE) await new Promise<void>((resume) => waiting.push(resume));
    else active++;
    try {
      return await task();
    } finally {
      const resume = waiting.shift();
      if (resume) resume();
      else active--;
    }
  };
}

const queues = new WeakMap<object, ReturnType<typeof queue>>();

/** A cursor belongs to one paginated query. A new query without a cursor resolves latest. */
export function createSnapshotReader(
  reader: any,
  cache: QueryCache,
  viewer?: string | null,
  bound?: Snapshot,
) {
  const provider = reader?.runner?.provider ?? reader?.runner;
  const from = viewer || ZeroAddress;
  const source = String(reader?.target ?? "").toLowerCase();
  const pagers = new Map<string, ReadCursor>();
  const schedule = queues.get(provider) ?? queue();
  if (provider) queues.set(provider, schedule);

  async function run<T>(
    read: (snapshot: Snapshot) => Promise<T>,
    cursor: ReadCursor = {},
  ): Promise<T> {
    if (bound) return read(bound);
    // In-process readers have no RPC transport. The browser uses a JsonRpcProvider.
    if (!provider?.send) {
      if (reader?.target) throw new Error("Reader requires a snapshot-capable RPC provider");
      return read({
        viewer: from,
        call: (method, ...args) => schedule(() => reader[method](...args)),
        callContract: (target, method, ...args) => schedule(() => target[method](...args)),
        memo: (_, load) => load(),
        getCode: (address, blockTag) => schedule(() => provider.getCode(address, blockTag)),
        ownerOf: async (tokenId) => {
          if (typeof reader?.ownerOf === "function") {
            return String(await schedule(() => reader.ownerOf(tokenId)));
          }
          const family =
            typeof reader?.DEEP_FAMILY === "function"
              ? await schedule(() => reader.DEEP_FAMILY())
              : undefined;
          const runner = reader?.runner ?? reader;
          if (!family || !runner) throw new Error("Family contract unavailable");
          return String(
            await schedule(() =>
              createChainContract(String(family), erc721, runner).ownerOf(tokenId),
            ),
          );
        },
      });
    }

    const epoch = cache.get<object>("batch:epoch", 0) ?? {};
    cache.set("batch:epoch", epoch);
    const rpc = (method: string, params: unknown[]) =>
      schedule<any>(() => provider.send(method, params));
    // Not the chain: the cache already belongs to one, and a block hash names one block.
    const scope = source + ":" + from.toLowerCase();
    let calls = 0;
    let codeReads = 0;
    const degraded = new Set<string>();
    const assertCurrent = () => {
      if (cache.get("batch:epoch", 0) !== epoch) throw new InvalidatedSnapshot("Read invalidated");
    };
    const blockAt = async (height: string): Promise<Block> => {
      const block = await rpc("eth_getBlockByNumber", [height, false]);
      if (!block?.number || !block.hash) throw new LostSnapshot("Block unavailable");
      return { number: block.number, hash: block.hash.toLowerCase() };
    };

    try {
      for (let attempt = 0; ; ++attempt) {
        const previous =
          !attempt && cursor.epoch === epoch && cursor.scope === scope ? cursor.block : undefined;
        let cancelled = false;
        let prefix: string | undefined;
        if (cursor.fixed && !previous) throw new LostSnapshot("Snapshot expired");
        try {
          // Neither answer depends on the other, so one round trip covers both checks.
          const [chain, network, block] = await Promise.all([
            rpc("eth_chainId", []),
            provider.getNetwork(),
            blockAt(previous?.number ?? "latest"),
          ]);
          if (BigInt(chain) !== network.chainId) throw new Error("RPC chain changed");
          if (previous && (block.number !== previous.number || block.hash !== previous.hash))
            throw new LostSnapshot("Reorganization");
          prefix = `batch:data:${scope}:${block.hash}:`;
          const memo = async <R>(key: string, load: () => Promise<R>): Promise<R> => {
            for (;;) {
              try {
                return await cache.fetchQuery(prefix! + key, load, 60_000, {
                  isStale: () => cancelled || cache.get("batch:epoch", 0) !== epoch,
                });
              } catch (error) {
                // Another read may have queued this request and stopped before sending it.
                if (cancelled || !hasCause(error, (cause) => cause instanceof StoppedRead))
                  throw error;
                assertCurrent();
              }
            }
          };
          const atBlock = async (
            rpcMethod: "eth_call" | "eth_getCode",
            input: unknown,
            label: string,
          ) => {
            for (let retry = 0; ; ) {
              const byHash = !numberOnly.has(provider);
              try {
                return await schedule(async () => {
                  assertCurrent();
                  if (cancelled) throw new StoppedRead("Read discarded");
                  if (rpcMethod === "eth_call") calls++;
                  else codeReads++;
                  return provider.send(rpcMethod, [
                    input,
                    byHash ? { blockHash: block.hash, requireCanonical: true } : block.number,
                  ]);
                });
              } catch (error) {
                if (lostBlock(error)) throw error;
                if (byHash && unsupportedHash(error)) {
                  numberOnly.add(provider);
                  degraded.add("block number fallback");
                  continue;
                }
                if (!transient(error) || retry++) {
                  degraded.add(label + " failed");
                  throw error;
                }
                degraded.add(label + " retry");
                await new Promise((resolve) => setTimeout(resolve, 150));
              }
            }
          };
          const invoke = async (to: string, abi: Interface, method: string, args: unknown[]) => {
            const data = abi.encodeFunctionData(method, args);
            return memo(to + ":" + data, async () => {
              const encoded = await atBlock("eth_call", { to, from, data }, method);
              try {
                const result = abi.decodeFunctionResult(method, encoded);
                const invalid = checkResultErrors(result);
                if (invalid.length) throw invalid[0].error;
                return result.length === 1 ? result[0] : result;
              } catch (error) {
                degraded.add(method + " invalid response");
                throw error;
              }
            });
          };
          const call: Snapshot["call"] = (method, ...args) =>
            invoke(source, reader.interface, method, args);
          const callContract: Snapshot["callContract"] = async (target, method, ...args) =>
            invoke((await target.getAddress()).toLowerCase(), target.interface, method, args);
          const ownerOf: Snapshot["ownerOf"] = async (tokenId) =>
            String(
              await invoke(String(await call("DEEP_FAMILY")).toLowerCase(), erc721, "ownerOf", [
                tokenId,
              ]),
            );
          const anchor = { block, scope, epoch, fixed: true };
          const value = await read({
            viewer: from,
            call,
            callContract,
            memo,
            blockTag: block.number,
            anchor,
            getCode: (address) => atBlock("eth_getCode", address, "eth_getCode"),
            ownerOf,
          });
          const [end, endChain] = await Promise.all([
            blockAt(block.number),
            rpc("eth_chainId", []),
          ]);
          assertCurrent();
          if (endChain !== chain) throw new Error("RPC chain changed");
          if (end.number !== block.number || end.hash !== block.hash)
            throw new LostSnapshot("Reorganization");
          cache.trim("batch:data:", 256);
          if (!cursor.fixed) Object.assign(cursor, { block, scope, epoch });
          return value;
        } catch (error) {
          cancelled = true;
          assertCurrent();
          if (prefix && (lostBlock(error) || errorText(error) === "RPC chain changed"))
            cache.clear(prefix);
          if (cursor.fixed || attempt || !lostBlock(error)) throw error;
          degraded.add("snapshot restart");
        }
      }
    } finally {
      if (degraded.size)
        console.warn("Reader RPC degradation", { causes: [...degraded], calls, codeReads });
    }
  }

  function page<T>(
    key: string,
    offset: number,
    read: (snapshot: Snapshot) => Promise<T>,
    cursor?: ReadCursor,
  ) {
    if (cursor) return run(read, cursor);
    const normalized = key.toLowerCase();
    const pager = offset ? (pagers.get(normalized) ?? {}) : {};
    if (pagers.size >= 32) pagers.delete(pagers.keys().next().value!);
    pagers.set(normalized, pager);
    return run(read, pager);
  }
  return { run, page };
}

/** Split only item-specific failures. Never turn a lost block or a transport outage into empty data. */
export function canSplit(error: unknown) {
  return (
    !lostBlock(error) &&
    !transient(error) &&
    !/network error|failed to fetch/i.test(errorText(error))
  );
}

export async function readBatches<T, R>(
  keys: T[],
  limit: number,
  fetch: (batch: T[]) => Promise<R[]>,
  { required = false } = {},
): Promise<Array<{ value: R } | { error: unknown }>> {
  type Result = { value: R } | { error: unknown };
  // The split budget is separate from primary calls, so corrupt profiles on
  // one page cannot prevent us from reading ownership on subsequent pages.
  let failures = 0;
  async function part(batch: T[]): Promise<Result[]> {
    try {
      const rows = await fetch(batch);
      if (rows.length !== batch.length) throw new Error("Incomplete batch");
      return rows.map((value) => ({ value }));
    } catch (error) {
      if (lostBlock(error)) throw error;
      if (++failures >= MAX_FAILURES || batch.length === 1 || !canSplit(error)) {
        if (required) throw error;
        return batch.map(() => ({ error }));
      }
      const mid = Math.ceil(batch.length / 2);
      return [...(await part(batch.slice(0, mid))), ...(await part(batch.slice(mid)))];
    }
  }
  const results: Result[] = [];
  for (let start = 0; start < keys.length; start += limit) {
    results.push(...(await part(keys.slice(start, start + limit))));
  }
  return results;
}
