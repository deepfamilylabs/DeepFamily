import { describe, expect, it } from "vitest";

import type { NodeData } from "../../../shared/model";
import { getNodeUi } from "./nodeUi";

const id = "0xabc-v-1";

function node(tokenId: string): NodeData {
  return {
    id,
    personHash: "0xabc",
    versionIndex: 1,
    tokenId,
    fullName: "Example Person",
  };
}

describe("getNodeUi public names", () => {
  it("identifies an unminted version by hash", () => {
    const ui = getNodeUi(id, { [id]: node("0") });
    expect(ui.fullName).toBeUndefined();
    expect(ui.tokenId).toBeUndefined();
    expect(ui.titleText).toContain("0xabc");
  });

  it("displays the minted NFT's name", () => {
    const ui = getNodeUi(id, { [id]: { ...node("42"), latestTokenId: "76", pinnedTokenId: "42" } });
    expect(ui.titleText).toBe("Example Person");
    expect(ui.tokenId).toBe("42");
  });
});
