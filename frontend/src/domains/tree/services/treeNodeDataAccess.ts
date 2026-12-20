import { QueryCache } from "../../../shared/cache/QueryCache";
import { createSnapshotReader } from "../../../shared/clients/readSnapshot";
import { isIndexedDBSupported } from "../../../shared/cache/persistence";
import {
  applyOwnerToTokenNode,
  applyNodeDetailNftDetails,
  applyStoryDataToNode,
  buildNodeFromNftDetails,
  buildStorySnapshot,
  findNodeByTokenId,
  findNodeEntryByTokenId,
  findNodeIdByTokenId,
  type NodeData,
  type ParsedNftDetails,
  type StoryDataResult,
} from "../../../shared/model";
import { readTreeNodesSnapshot } from "./treeNodesPersistence";

import type { PersonReadGateway } from "../../../shared/clients/personReadGateway";

type RefLike<T> = { current: T };
type SetNodesData = (updater: (prev: Record<string, NodeData>) => Record<string, NodeData>) => void;

interface TreeNodeDataAccessOptions {
  api: {
    getNFTDetails: (tokenId: string, options?: { ttlMs?: number }) => Promise<ParsedNftDetails>;
    getCompleteStory: PersonReadGateway["getCompleteStory"];
  } | null;
  contract: any;
  nftContract?: any;
  contractAddress?: string | null;
  provider: any;
  nodesDataRef: RefLike<Record<string, NodeData>>;
  setNodesData: SetNodesData;
  storageNS: string;
  nftDetailsTtlMs: number;
  storyTtlMs: number;
  storyPageLimit: number;
}

export interface TreeNodeDataAccess {
  getNodeByTokenId: (tokenId: string) => Promise<NodeData | null>;
  getStoryData: (tokenId: string, opts?: { nodeIdHint?: string }) => Promise<StoryDataResult>;
  preloadStoryData: (tokenId: string) => void;
  getOwnerOf: (tokenId: string) => Promise<string | null>;
}

const isStale = (fetchedAt?: number, ttlMs?: number) => {
  if (!Number.isFinite(fetchedAt)) return true;
  const ttl = Number(ttlMs ?? 0);
  if (ttl <= 0) return false;
  return Date.now() - Number(fetchedAt) > ttl;
};

async function readPersistedNodesData(storageNS: string): Promise<Record<string, NodeData> | null> {
  if (!isIndexedDBSupported()) return null;
  try {
    return await readTreeNodesSnapshot(`${storageNS}::nodesData`);
  } catch {
    return null;
  }
}

export function createTreeNodeDataAccess(options: TreeNodeDataAccessOptions): TreeNodeDataAccess {
  const revalidating = new Set<string>();
  const getNodeByTokenId = async (tokenId: string): Promise<NodeData | null> => {
    const cachedNode = findNodeByTokenId(options.nodesDataRef.current, tokenId);
    if (cachedNode?.disclosureMask !== undefined) return cachedNode;

    const persistedNodes = await readPersistedNodesData(options.storageNS);
    if (persistedNodes) {
      const persistedEntry = findNodeEntryByTokenId(persistedNodes, tokenId);
      if (persistedEntry?.[1].disclosureMask !== undefined) return persistedEntry[1];
    }

    if (!options.api) return null;
    try {
      const nftDetails = await options.api.getNFTDetails(tokenId, {
        ttlMs: options.nftDetailsTtlMs,
      });
      const node = buildNodeFromNftDetails(tokenId, nftDetails);
      // A token page can open an older submission. The graph is keyed by version.
      options.setNodesData((prev) => applyNodeDetailNftDetails({
        nodesData: prev, selected: node, tokenId, nftDetails,
      }));
      return node;
    } catch {
      return null;
    }
  };

  const getStoryData = async (
    tokenId: string,
    opts?: { nodeIdHint?: string },
  ): Promise<StoryDataResult> => {
    const scheduleStoryRevalidate = (key: string, run: () => Promise<void>) => {
      if (revalidating.has(key)) return;
      revalidating.add(key);
      run()
        .catch(() => {})
        .finally(() => {
          revalidating.delete(key);
        });
    };

    const fetchAndStoreStory = async (
      effectiveTokenId: string,
      nodeIdToUpdate?: string,
    ): Promise<StoryDataResult> => {
      if (!options.provider || !options.contractAddress || !options.contract) {
        throw new Error("Provider or contract address not available");
      }

      if (!options.api) throw new Error("Story reference reader is unavailable");
      const storyData = await options.api.getCompleteStory(effectiveTokenId, options.storyPageLimit);
      if (nodeIdToUpdate) {
        options.setNodesData((prev) => prev[nodeIdToUpdate]?.tokenId === effectiveTokenId
          ? applyStoryDataToNode(prev, nodeIdToUpdate, storyData)
          : prev);
      }
      return storyData;
    };

    const findNodeIdByToken = () => findNodeIdByTokenId(options.nodesDataRef.current, tokenId);
    const hint = opts?.nodeIdHint;
    let nodeId = hint && options.nodesDataRef.current[hint]?.tokenId === tokenId
      ? hint
      : findNodeIdByToken();
    let nodeFromLookup: NodeData | undefined;
    if (!nodeId) {
      const node = await getNodeByTokenId(tokenId);
      if (node) {
        nodeId = node.id;
        nodeFromLookup = node;
      }
    }

    if (nodeId) {
      const node = nodeFromLookup || options.nodesDataRef.current[nodeId];
      if (node?.tokenId === tokenId && node.storyMetadata && Array.isArray(node.storyRecords)) {
        const stale = isStale(node.storyFetchedAt, options.storyTtlMs);
        const storySnapshot = buildStorySnapshot(node.storyRecords, node.storyMetadata);
        if (stale) {
          scheduleStoryRevalidate(`story:${String(tokenId)}`, async () => {
            await fetchAndStoreStory(String(tokenId), nodeId);
          });
        }
        return {
          records: storySnapshot.records,
          fullStory: storySnapshot.fullStory,
          integrity: storySnapshot.integrity,
          metadata: node.storyMetadata,
          loading: false,
          fetchedAt: Number(node.storyFetchedAt || 0),
        };
      }
    }

    if (!options.provider || !options.contractAddress || !options.contract) {
      throw new Error("Provider or contract address not available");
    }

    const ensuredNodeId = nodeId || findNodeIdByToken();
    return await fetchAndStoreStory(String(tokenId), ensuredNodeId);
  };

  const preloadStoryData = (tokenId: string) => {
    getStoryData(tokenId).catch(() => {
      /* silent */
    });
  };

  const getOwnerOf = async (tokenId: string): Promise<string | null> => {
    // A transfer can invalidate the owner even when the public profile is unchanged.
    const nftContract = options.nftContract ?? options.contract;
    if (!nftContract?.ownerOf) return null;

    try {
      const owner = await createSnapshotReader(nftContract, new QueryCache()).run(({ call }) =>
        call("ownerOf", tokenId),
      );
      options.setNodesData((prev) => applyOwnerToTokenNode(prev, tokenId, owner));
      return owner;
    } catch {
      return null;
    }
  };

  return {
    getNodeByTokenId,
    getStoryData,
    preloadStoryData,
    getOwnerOf,
  };
}
