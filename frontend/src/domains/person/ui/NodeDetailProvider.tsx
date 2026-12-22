import React, { createContext, useContext, useMemo, useState, useCallback, useEffect } from "react";
import NodeDetailModal from "./NodeDetailModal";
import type { TrustedEndorserAccess } from "../model/trustedEndorserTypes";
import {
  keepReadDetail,
  resolveSelectedNodeData,
  type NodeData,
  type PinChange,
  type NodeKeyMinimal,
} from "../../../shared/model";
import { usePersonGateway } from "../queries";
import { useTranslation } from "react-i18next";
import { getFriendlyErrorMessage } from "../../../shared/lib/errors";

interface NodeDetailValue {
  open: boolean;
  selected: NodeKeyMinimal | null;
  selectedNodeData: NodeData | null;
  loading: boolean;
  error: string | null;
  openNode: (k: NodeKeyMinimal) => void;
  close: () => void;
}

const NodeDetailProviderContext = createContext<NodeDetailValue | undefined>(undefined);

export interface NodeDetailProviderProps {
  children: React.ReactNode;
  nodesData: Record<string, NodeData>;
  trustedEndorserAccess?: TrustedEndorserAccess;
  onPinConfirmed?: (change: PinChange) => Promise<void>;
  mergeNodeDetail: (node: NodeData) => void;
}

export function NodeDetailProvider({
  children,
  nodesData,
  trustedEndorserAccess,
  mergeNodeDetail,
  onPinConfirmed,
}: NodeDetailProviderProps) {
  const [selected, setSelected] = useState<NodeKeyMinimal | null>(null);

  const openNode = useCallback((k: NodeKeyMinimal) => {
    setSelected(k);
  }, []);
  const close = useCallback(() => {
    setSelected(null);
  }, []);

  const treeNode = resolveSelectedNodeData(nodesData, selected);
  // Only this read has the owner and the story records. A tree that is replaced while the
  // window is open comes without them.
  const [detail, setDetail] = useState<{ selected: NodeKeyMinimal; node: NodeData } | null>(null);
  const selectedNodeData = useMemo(
    () => (detail && detail.selected === selected ? keepReadDetail(treeNode, detail.node) : treeNode),
    [detail, selected, treeNode],
  );

  const gateway = usePersonGateway();
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const error = failure
    ? getFriendlyErrorMessage(failure, t, t("person.partialDetail", "Some details could not be loaded."))
    : null;
  const revision = selectedNodeData?.tokenId;
  const loaded = React.useRef<{ selected: NodeKeyMinimal; gateway: typeof gateway; tokenId?: string }>();

  useEffect(() => {
    if (!gateway || !selected) {
      loaded.current = undefined;
      setLoading(false);
      setFailure(null);
      return;
    }
    // The merge itself updates the tree. Only a different selection or an external
    // token change should start another read.
    const previous = loaded.current;
    if (previous?.selected === selected && previous.gateway === gateway && previous.tokenId === revision)
      return;
    let cancelled = false;
    setLoading(true);
    setFailure(null);
    const showError = (err: unknown) => {
      if (!cancelled) setFailure(err);
    };
    void gateway.getNodeDetail(selected.personHash, selected.versionIndex, () => cancelled)
      .then(({ node, warning }) => {
        if (cancelled) return;
        loaded.current = { selected, gateway, tokenId: node.tokenId };
        setLoading(false);
        setDetail({ selected, node });
        mergeNodeDetail(node);
        if (warning) showError(warning);
      })
      .catch((err) => {
        if (!cancelled) setLoading(false);
        showError(err);
      });
    return () => { cancelled = true; };
  }, [gateway, selected, revision, mergeNodeDetail]);

  return (
    <NodeDetailProviderContext.Provider
      value={{ open: !!selected, selected, selectedNodeData, loading, error, openNode, close }}
    >
      {children}
      <NodeDetailModal
        open={!!selected}
        onClose={close}
        nodeData={selectedNodeData}
        fallback={{ hash: selected?.personHash || "", versionIndex: selected?.versionIndex }}
        loading={loading}
        error={error}
        trustedEndorserAccess={trustedEndorserAccess}
        onPinConfirmed={onPinConfirmed}
      />
    </NodeDetailProviderContext.Provider>
  );
}

export function useNodeDetail() {
  const nodeDetail = useContext(NodeDetailProviderContext);
  if (!nodeDetail) throw new Error("useNodeDetail must be used within NodeDetailProvider");
  return nodeDetail;
}
