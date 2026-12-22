import { useCallback, useEffect, useMemo, useState } from "react";
import { useTreeGraphData, useTreeNodeAccess } from "../../domains/tree";
import { InvalidatedSnapshot } from "../../shared/clients/readSnapshot";
import { isMinted, type NodeData } from "../../shared/model";

function tokenKey(nodes: NodeData[]) {
  const ids = new Set<string>();
  for (const node of nodes) {
    if (node.tokenId && isMinted(node)) ids.add(node.tokenId);
  }
  return [...ids].sort().join(",");
}

/** Every validated traversal publishes a new reachable-node list, and so does a tree saved on
 * an earlier visit. Keep these page-only previews local to that tree and the current Reader. */
export function useStoryPreviews(nodes: NodeData[], biographyNodes: NodeData[]) {
  const { rootExists, reachableNodeIds, graphAnchor } = useTreeGraphData();
  const { getStoryPreviews } = useTreeNodeAccess();
  const ids = useMemo(() => (rootExists ? tokenKey(nodes) : ""), [rootExists, nodes]);
  const wanted = useMemo(
    () => (!ids || biographyNodes === nodes ? ids : tokenKey(biographyNodes)),
    [ids, nodes, biographyNodes],
  );
  // Start at the graph's block. Stories belong to tokens and only grow, so the reads may move
  // to the latest block after a mint, pin or story receipt, or when the RPC pruned this one.
  // A saved tree has no block, so its stories come from the latest one.
  const scope = useMemo(
    () => ({
      getStoryPreviews,
      reachableNodeIds,
      saved: !graphAnchor,
      cursor: { ...graphAnchor, fixed: false },
    }),
    [getStoryPreviews, reachableNodeIds, graphAnchor],
  );
  const request = useMemo(() => ({ scope, ids, wanted }), [scope, ids, wanted]);
  type Rows = Awaited<ReturnType<NonNullable<typeof getStoryPreviews>>>;
  const [result, setResult] = useState<{ request: typeof request; rows: Rows; failed: boolean }>();
  // The tree that replaces a saved one keeps its stories, because this visit just read them.
  const last = result?.request.scope;
  const rows =
    last === scope || (last?.saved && last.getStoryPreviews === getStoryPreviews)
      ? result?.rows
      : undefined;
  const pending = Boolean(ids && getStoryPreviews && result?.request !== request);

  useEffect(() => {
    if (!pending || !getStoryPreviews) return;
    const biographies = new Set(wanted.split(","));
    const missing = ids.split(",").filter((id) => {
      const row = rows?.get(id);
      return (
        !row ||
        (biographies.has(id) &&
          row.storyMetadata.biographyPayloadLength !== undefined &&
          row.nftPublicStory === undefined)
      );
    });
    let cancelled = false;
    const load = async () => {
      const next = new Map(rows);
      let failed = false;
      try {
        if (missing.length) {
          const read = () => getStoryPreviews(missing, biographies, () => cancelled, scope.cursor);
          const previews = await read().catch((error: unknown) => {
            // A receipt may arrive during the read. Restart once, as the graph does.
            if (cancelled || !(error instanceof InvalidatedSnapshot)) throw error;
            return read();
          });
          for (const [id, preview] of previews) next.set(id, preview);
        }
      } catch {
        failed = true;
      }
      if (!cancelled) setResult({ request, rows: next, failed });
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [pending, getStoryPreviews, wanted, ids, rows, request, scope]);

  const attach = useCallback(
    (node: NodeData) => {
      const preview = node.tokenId && rows?.get(node.tokenId);
      // A completed detail read owns both its metadata and records.
      if (
        !preview ||
        (node.storyRecords && node.storyRecords.length === node.storyMetadata?.totalRecords)
      )
        return node;
      return { ...node, ...preview };
    },
    [rows],
  );
  const incomplete = useMemo(
    () =>
      result?.request === request &&
      (result.failed || wanted.split(",").some((id) => result.rows.get(id)?.biographyUnavailable)),
    [result, request, wanted],
  );
  return { attach, pending, incomplete };
}
