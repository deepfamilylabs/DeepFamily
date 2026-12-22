import { describe, expect, it } from "vitest";
import { buildNodeFromNftDetails } from "./tokenNode";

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
    });

    expect(node).toMatchObject({
      id: "0xabc-v-2",
      tokenId: "42",
      fullName: "Alice",
      fatherHash: "0xfather",
      endorsementCount: 7,
    });
  });
});
