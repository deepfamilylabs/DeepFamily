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
    expect(ui.avatarTokenId).toBeUndefined();
    expect(ui.titleText).toContain("0xabc");
  });

  it("keeps the minted name without reserving space for a missing portrait", () => {
    const ui = getNodeUi(id, { [id]: { ...node("42"), hasAvatar: false } });
    expect(ui.titleText).toBe("Example Person");
    expect(ui.avatarTokenId).toBeUndefined();
  });

  it("uses the pinned token for an uploaded portrait", () => {
    const ui = getNodeUi(id, { [id]: { ...node("42"), hasAvatar: true, latestTokenId: "76", pinnedTokenId: "42" } });
    expect(ui.titleText).toBe("Example Person");
    expect(ui.avatarTokenId).toBe("42");
  });
});
