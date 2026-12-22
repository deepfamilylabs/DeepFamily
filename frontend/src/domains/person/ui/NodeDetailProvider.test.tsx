// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NodeDetailProvider, useNodeDetail } from "./NodeDetailProvider";
import { makeNodeId, type NodeData } from "../../../shared/model";

const mocks = vi.hoisted(() => ({
  nodesData: {} as Record<string, NodeData>,
  mergeNodeDetail: vi.fn(),
  gateway: { getNodeDetail: vi.fn() },
}));

vi.mock("../queries", () => ({ usePersonGateway: () => mocks.gateway }));

vi.mock("./NodeDetailModal", () => ({
  default: (props: any) => (
    <div data-testid="node-detail-modal" data-open={props.open ? "true" : "false"}>
      <div data-testid="fallback-hash">{props.fallback.hash}</div>
      <div data-testid="fallback-version">{String(props.fallback.versionIndex ?? "")}</div>
      <div data-testid="node-name">{props.nodeData?.fullName ?? ""}</div>
      <div data-testid="node-token">{props.nodeData?.tokenId ?? ""}</div>
      <div data-testid="node-owner">{props.nodeData?.owner ?? ""}</div>
      <div data-testid="node-endorsements">{props.nodeData?.endorsementCount ?? ""}</div>
      <div data-testid="loading">{props.loading ? "true" : "false"}</div>
      <div data-testid="error">{props.error ?? ""}</div>
      <button type="button" onClick={props.onClose}>
        close
      </button>
    </div>
  ),
}));

function Harness() {
  const nodeDetail = useNodeDetail();
  return (
    <>
      <button
        type="button"
        onClick={() => nodeDetail.openNode({ personHash: "0xperson", versionIndex: 2 })}
      >
        open
      </button>
      <div data-testid="context-open">{nodeDetail.open ? "true" : "false"}</div>
      <div data-testid="context-name">{nodeDetail.selectedNodeData?.fullName ?? ""}</div>
    </>
  );
}

describe("NodeDetailProvider", () => {
  beforeEach(() => {
    const id = makeNodeId("0xperson", 2);
    mocks.nodesData = {
      [id]: {
        id,
        personHash: "0xperson",
        versionIndex: 2,
        fullName: "Cached Ada",
        tokenId: "7",
      },
    };
    mocks.mergeNodeDetail.mockReset();
    mocks.gateway.getNodeDetail.mockReset().mockResolvedValue({ node: mocks.nodesData[id] });
  });

  afterEach(() => {
    cleanup();
  });

  it("opens the modal with selected node data and closes through the modal handler", async () => {
    render(
      <NodeDetailProvider nodesData={mocks.nodesData} mergeNodeDetail={mocks.mergeNodeDetail}>
        <Harness />
      </NodeDetailProvider>,
    );

    expect(screen.getByTestId("node-detail-modal").getAttribute("data-open")).toBe("false");
    expect(screen.getByTestId("context-open").textContent).toBe("false");

    await act(async () => {
      screen.getByText("open").click();
    });

    expect(screen.getByTestId("node-detail-modal").getAttribute("data-open")).toBe("true");
    expect(screen.getByTestId("context-open").textContent).toBe("true");
    expect(screen.getByTestId("fallback-hash").textContent).toBe("0xperson");
    expect(screen.getByTestId("fallback-version").textContent).toBe("2");
    expect(screen.getByTestId("node-name").textContent).toBe("Cached Ada");
    expect(screen.getByTestId("context-name").textContent).toBe("Cached Ada");

    await act(async () => {
      screen.getByText("close").click();
    });

    expect(screen.getByTestId("node-detail-modal").getAttribute("data-open")).toBe("false");
    expect(screen.getByTestId("fallback-hash").textContent).toBe("");
    expect(screen.getByTestId("context-open").textContent).toBe("false");
  });

  it("merges a single SDK result with its warning, without refetching on its own merge", async () => {
    const node = { ...Object.values(mocks.nodesData)[0], tokenId: "42", fullName: "Fetched Ada" };
    mocks.gateway.getNodeDetail.mockResolvedValue({ node, warning: new Error("archive unavailable") });
    const renderProvider = (nodes: Record<string, NodeData>) => (
      <NodeDetailProvider nodesData={nodes} mergeNodeDetail={mocks.mergeNodeDetail}>
        <Harness />
      </NodeDetailProvider>
    );
    const view = render(renderProvider(mocks.nodesData));
    await act(async () => { screen.getByText("open").click(); });
    expect(mocks.gateway.getNodeDetail).toHaveBeenCalledWith("0xperson", 2, expect.any(Function));
    await waitFor(() => expect(mocks.mergeNodeDetail).toHaveBeenCalledWith(node));
    view.rerender(renderProvider({[node.id]: node}));
    expect(screen.getByTestId("node-name").textContent).toBe("Fetched Ada");
    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("error").textContent).toBeTruthy();
    expect(mocks.gateway.getNodeDetail).toHaveBeenCalledTimes(1);
    expect(mocks.mergeNodeDetail).toHaveBeenCalledTimes(1);
  });

  it("keeps what it read when the tree is replaced, unless the person shows another NFT", async () => {
    const [saved] = Object.values(mocks.nodesData);
    const detail = { ...saved, owner: "0xowner", endorsementCount: 1 };
    mocks.gateway.getNodeDetail.mockResolvedValue({ node: detail });
    const renderProvider = (nodes: Record<string, NodeData>) => (
      <NodeDetailProvider nodesData={nodes} mergeNodeDetail={mocks.mergeNodeDetail}>
        <Harness />
      </NodeDetailProvider>
    );
    const view = render(renderProvider(mocks.nodesData));
    await act(async () => { screen.getByText("open").click(); });
    view.rerender(renderProvider({ [saved.id]: detail }));
    const text = (field: string) => screen.getByTestId("node-" + field).textContent;
    expect(text("owner")).toBe("0xowner");

    // A tree has no owner. Its own fields are newer than the detail.
    view.rerender(renderProvider({ [saved.id]: { ...saved, owner: undefined, endorsementCount: 2 } }));
    expect([text("owner"), text("endorsements")]).toEqual(["0xowner", "2"]);
    view.rerender(renderProvider({}));
    expect([text("owner"), text("name")]).toEqual(["0xowner", "Cached Ada"]);
    expect(mocks.gateway.getNodeDetail).toHaveBeenCalledOnce();

    mocks.gateway.getNodeDetail.mockReturnValue(new Promise(() => {}));
    view.rerender(renderProvider({ [saved.id]: { ...saved, tokenId: "8", fullName: "New NFT" } }));
    expect([text("owner"), text("name")]).toEqual(["", "New NFT"]);
    expect(mocks.gateway.getNodeDetail).toHaveBeenCalledTimes(2);
  });

  it("discards a detail that finishes after closing", async () => {
    let finish!: (value: unknown) => void;
    mocks.gateway.getNodeDetail.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(
      <NodeDetailProvider nodesData={mocks.nodesData} mergeNodeDetail={mocks.mergeNodeDetail}>
        <Harness />
      </NodeDetailProvider>,
    );
    await act(async () => { screen.getByText("open").click(); });
    await act(async () => { screen.getByText("close").click(); });
    await act(async () => { finish({ node: Object.values(mocks.nodesData)[0] }); });
    expect(mocks.mergeNodeDetail).not.toHaveBeenCalled();
  });
});
