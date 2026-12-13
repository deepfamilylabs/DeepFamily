import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

const JSON_PREFIX = "data:application/json;base64,";
const SVG_PREFIX = "data:image/svg+xml;base64,";

// Treat RPC responses as untrusted. Never navigate to tokenURI, mount the markup
// in the document or dereference a URL supplied in place of the embedded image.
export function nftArtworkSource(tokenURI: string | undefined): string | undefined {
  if (typeof tokenURI !== "string" || !tokenURI.startsWith(JSON_PREFIX) || tokenURI.length > 131072) return;
  try {
    const bytes = Uint8Array.from(atob(tokenURI.slice(JSON_PREFIX.length)), c => c.charCodeAt(0));
    const metadata = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const image = metadata?.image;
    if (
      typeof image === "string" &&
      image.startsWith(SVG_PREFIX) &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(image.slice(SVG_PREFIX.length))
    ) return image;
  } catch {
    // A corrupt image cannot hide the independently decoded NFT profile.
  }
}

export function NftArtwork({
  tokenURI,
  thumbnailId,
}: {
  tokenURI?: string;
  thumbnailId?: string | number;
}) {
  const { t } = useTranslation();
  const image = useMemo(() => nftArtworkSource(tokenURI), [tokenURI]);
  const [failed, setFailed] = useState<string>();
  if (!image || image === failed) return null;
  const label = t("familyTree.nodeDetail.avatar", "NFT image");
  return (
    <img
      alt={thumbnailId ? `${label} #${thumbnailId}` : label}
      width={144}
      height={144}
      loading={thumbnailId ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      onError={() => setFailed(image)}
      src={image}
      className={thumbnailId
        ? "absolute inset-0 size-full object-contain"
        : "h-auto w-32 shrink-0 rounded-xl sm:w-36"}
    />
  );
}
