import { afterEach, describe, expect, it, vi } from "vitest";
import { decodePortrait, stripJpegMetadata } from "./mintAvatar";

describe("local portrait preparation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["image/svg+xml", "<svg/>"],
    ["image/png", "<svg/>"],
    ["image/jpeg", "not a jpeg"],
    ["image/webp", "RIFF0000WAVE"],
  ])("checks the %s signature before decoding", async (type, contents) => {
    const decode = vi.fn();
    vi.stubGlobal("createImageBitmap", decode);
    await expect(decodePortrait(new File([contents], "image", { type }))).rejects.toThrow(
      "Unsupported portrait",
    );
    expect(decode).not.toHaveBeenCalled();
  });

  it("discards an oversized decoded image", async () => {
    const image = { width: 8192, height: 8192, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(image));
    const file = new File([Uint8Array.of(255, 216, 255)], "image.jpg", { type: "image/jpeg" });
    await expect(decodePortrait(file)).rejects.toThrow("dimensions too large");
    expect(image.close).toHaveBeenCalledOnce();
  });

  it("strips the encoder's APP and comment segments while retaining the entire scan", () => {
    const start = [255, 216];
    const table = [255, 219, 0, 4, 17, 18];
    const scan = [255, 218, 0, 8, 1, 1, 0, 0, 63, 0, 88, 255, 0, 41, 255, 217];
    const metadata = [224, 225, 226, 239, 254].flatMap((marker) => [255, marker, 0, 4, 33, 34]);
    const jpeg = Uint8Array.from([...start, ...metadata, ...table, ...scan]);
    expect(stripJpegMetadata(jpeg)).toEqual(Uint8Array.from([...start, ...table, ...scan]));
  });

  it("rejects truncated segments and images with no scan", () => {
    expect(() => stripJpegMetadata(Uint8Array.of(255, 216, 255, 225, 0, 9, 255, 217))).toThrow(
      "Invalid JPEG header",
    );
    expect(() => stripJpegMetadata(Uint8Array.of(255, 216, 255, 225, 0, 2, 255, 217))).toThrow(
      "Missing JPEG scan",
    );
  });
});
