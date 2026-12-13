const EDGE = 256;
const TARGET = 8192;
const LIMIT = 16384;
const HEADER = {
  "image/png": [137, 80, 78, 71, 13, 10, 26, 10],
  "image/jpeg": [255, 216, 255],
  "image/webp": [82, 73, 70, 70],
};

export async function decodePortrait(file: File) {
  const sig = HEADER[file.type as keyof typeof HEADER];
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (
    !Array.isArray(sig) ||
    !sig.every((value, i) => header[i] === value) ||
    (file.type === "image/webp" && String.fromCharCode(...header.slice(8)) !== "WEBP") ||
    file.size > 12 * 1024 * 1024
  )
    throw new Error("Unsupported portrait");
  const image = await createImageBitmap(file);
  if (image.width * image.height > 32_000_000) {
    image.close();
    throw new Error("Portrait dimensions too large");
  }
  return image;
}

// The original file never enters the encoder. Also drop APPn and COM segments
// inserted by the browser's canvas encoder (e.g. WebKit ICC profiles).
export function stripJpegMetadata(src: Uint8Array) {
  if (
    src[0] !== 255 ||
    src[1] !== 216 ||
    src[src.length - 2] !== 255 ||
    src[src.length - 1] !== 217
  )
    throw new Error("JPEG required");
  const dst = new Uint8Array(src.length);
  dst.set(src.subarray(0, 2));
  let out = 2;
  for (let i = 2; i + 4 < src.length; ) {
    const marker = src[i + 1];
    const length = (src[i + 2] << 8) + src[i + 3];
    if (src[i] !== 255 || length < 2 || i + 2 + length > src.length - 2)
      throw new Error("Invalid JPEG header");
    if (marker === 0xda) {
      dst.set(src.subarray(i), out);
      return dst.slice(0, out + src.length - i);
    }
    if ((marker < 0xe0 || marker > 0xef) && marker !== 0xfe) {
      dst.set(src.subarray(i, i + 2 + length), out);
      out += 2 + length;
    }
    i += 2 + length;
  }
  throw new Error("Missing JPEG scan");
}

export type PortraitCrop = { x: number; y: number; zoom: number };

export async function encodePortrait(image: ImageBitmap, { x, y, zoom }: PortraitCrop) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = EDGE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, EDGE, EDGE);
  context.imageSmoothingQuality = "high";
  const size = Math.min(image.width, image.height) / zoom;
  context.drawImage(
    image,
    (image.width - size) * x,
    (image.height - size) * y,
    size,
    size,
    0,
    0,
    EDGE,
    EDGE,
  );
  let fallback: Uint8Array | undefined;
  for (const quality of [0.92, 0.82, 0.72, 0.6, 0.48, 0.36, 0.25, 0.15, 0.08]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (blob?.type !== "image/jpeg") throw new Error("JPEG unavailable");
    const bytes = stripJpegMetadata(new Uint8Array(await blob.arrayBuffer()));
    if (bytes.length <= TARGET) return bytes;
    if (!fallback && bytes.length <= LIMIT) fallback = bytes;
  }
  if (fallback) return fallback;
  throw new Error("Portrait exceeds limit");
}
