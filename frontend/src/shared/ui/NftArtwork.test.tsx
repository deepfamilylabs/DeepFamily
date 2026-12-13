import { describe, expect, it } from "vitest";
import { nftArtworkSource } from "./NftArtwork";

const prefix = "data:application/json;base64,";
const asMetadata = (image: unknown) => {
  const bytes = new TextEncoder().encode(JSON.stringify({ name: "小鱼", image }));
  return prefix + btoa(String.fromCharCode(...bytes));
};

describe("nftArtworkSource", () => {
  it("reads the embedded SVG from UTF-8 metadata", () => {
    const svg = "data:image/svg+xml;base64," + btoa("<svg/>");
    expect(nftArtworkSource(asMetadata(svg))).toBe(svg);
  });

  it("omits corrupt or external metadata and non-embedded image sources", () => {
    const invalid = [
      undefined,
      "https://example.com/token.json",
      prefix + "!!!",
      prefix + btoa("invalid JSON"),
      prefix + "A".repeat(131072),
      asMetadata("https://example.com/image.svg"),
      asMetadata("data:image/svg+xml,<svg/>"),
      asMetadata("data:image/svg+xml;base64,???"),
      asMetadata(1),
    ];
    for (const uri of invalid) expect(nftArtworkSource(uri)).toBeUndefined();
  });
});
