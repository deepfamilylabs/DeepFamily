import { describe, expect, it } from "vitest";
import {
  applyOwnerToTokenNode,
  buildNodeFromNftDetails,
  getOwnerFromTokenNode,
} from "./tokenNode";

describe("tokenNode", () => {
  it("builds a node from nft details", () => {
    const node = buildNodeFromNftDetails("42", {
      personHash: "0xabc",
      versionIndex: 2,
      version: {
        fatherHash: "0xfather",
      },
      core: {
        fullName: "Alice",
        gender: 2,
      },
      endorsementCount: 7,
      nftTokenURI: "ipfs://token",
    });

    expect(node).toMatchObject({
      id: "0xabc-v-2",
      tokenId: "42",
      fullName: "Alice",
      fatherHash: "0xfather",
      endorsementCount: 7,
      nftTokenURI: "ipfs://token",
    });
  });

  it("updates the owner only for the matching token", () => {
    const nodes = {
      "0xabc-v-2": {
        personHash: "0xabc",
        versionIndex: 2,
        id: "0xabc-v-2",
        tokenId: "42",
      },
    };

    expect(getOwnerFromTokenNode(nodes, "42")).toBeNull();
    expect(applyOwnerToTokenNode(nodes, "41", "0xother")).toBe(nodes);

    const withOwner = applyOwnerToTokenNode(nodes, "42", "0xowner");
    expect(withOwner["0xabc-v-2"]?.owner).toBe("0xowner");
    expect(getOwnerFromTokenNode(withOwner, "42")).toBe("0xowner");
  });
});
