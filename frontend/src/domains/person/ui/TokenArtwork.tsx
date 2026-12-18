import { useEffect, useRef, useState } from "react";
import { NftArtwork } from "../../../shared/ui/NftArtwork";
import { useTokenArtwork } from "../queries/useTokenArtwork";

type PortraitProps = { tokenId?: string | number; hasAvatar?: boolean };

export function PersonModalIcon({ tokenId, hasAvatar }: PortraitProps) {
  const uri = useTokenArtwork(tokenId, false, hasAvatar);
  return uri ? <NftArtwork tokenURI={uri} thumbnailId={tokenId} /> : null;
}

// One observer for the whole tree, including nodes moved by panning and zooming.
const visibility = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;

export function TokenThumbnail({
  tokenId,
  className,
  hasAvatar,
}: {
  tokenId: string | number;
  className: string;
  hasAvatar?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) visibility.get(entry.target)?.(entry.isIntersecting);
    });
    visibility.set(node, setVisible);
    observer.observe(node);
    return () => {
      visibility.delete(node);
      observer?.unobserve(node);
      if (!visibility.size) {
        observer?.disconnect();
        observer = undefined;
      }
    };
  }, [hasAvatar]);

  if (hasAvatar === false) return null;
  // Keep an observable point without reserving a flex slot before an image exists.
  return (
    <span
      ref={ref}
      className={`relative block shrink-0 overflow-hidden rounded-md empty:absolute empty:size-px empty:pointer-events-none ${className}`}
    >
      {visible && <TokenArtwork tokenId={tokenId} hasAvatar={hasAvatar} thumbnail />}
    </span>
  );
}

export function TokenArtwork({
  tokenId,
  thumbnail = false,
  hasAvatar,
}: PortraitProps & { thumbnail?: boolean }) {
  const uri = useTokenArtwork(tokenId, thumbnail, hasAvatar);
  return uri ? <NftArtwork tokenURI={uri} thumbnailId={thumbnail ? tokenId : undefined} /> : null;
}
