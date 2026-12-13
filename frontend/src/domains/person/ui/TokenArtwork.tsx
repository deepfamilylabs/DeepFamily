import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon, User } from "lucide-react";
import { NftArtwork } from "../../../shared/ui/NftArtwork";
import { useTokenArtwork } from "../queries/useTokenArtwork";

export function PersonModalIcon({ tokenId }: { tokenId?: string }) {
  const uri = useTokenArtwork(tokenId, false);
  return (
    <span className="relative grid size-full place-items-center overflow-hidden rounded-[inherit]">
      <User aria-hidden className="hidden size-[18px] only:block" strokeWidth={1.75} />
      {uri && <NftArtwork tokenURI={uri} thumbnailId={tokenId} />}
    </span>
  );
}

// One observer for the whole tree, including nodes moved by panning and zooming.
const visibility = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;

export function TokenThumbnail({
  tokenId,
  className,
}: {
  tokenId: string | number;
  className: string;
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
  }, []);

  return (
    <span
      ref={ref}
      className={`relative grid shrink-0 place-items-center overflow-hidden rounded-md text-ink-subtle ${className}`}
    >
      <ImageIcon aria-hidden className="hidden size-2/5 only:block" />
      {visible && <TokenArtwork tokenId={tokenId} thumbnail />}
    </span>
  );
}

export function TokenArtwork({
  tokenId,
  thumbnail = false,
}: {
  tokenId?: string | number;
  thumbnail?: boolean;
}) {
  const uri = useTokenArtwork(tokenId, thumbnail);
  return uri ? <NftArtwork tokenURI={uri} thumbnailId={thumbnail ? tokenId : undefined} /> : null;
}
