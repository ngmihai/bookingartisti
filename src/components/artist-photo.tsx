"use client";

import Image, { type ImageLoaderProps } from "next/image";
import { artistInitials } from "@/artist-initials";

export function photoLoader({ src, width }: ImageLoaderProps) {
  return `${src}?w=${width <= 128 ? 128 : width <= 256 ? 256 : width <= 512 ? 512 : width <= 1024 ? 1024 : 1600}`;
}

export function ArtistAvatar({
  photoId, alt, displayName, size, sizes, eager = false, className, monogramClassName,
}: {
  photoId: string | null;
  alt: string | null;
  displayName: string;
  size: number;
  sizes?: string;
  eager?: boolean;
  className: string;
  monogramClassName: string;
}) {
  if (photoId) {
    return (
      <Image
        src={`/api/v1/photos/${photoId}`}
        loader={photoLoader}
        alt={alt ?? ""}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : undefined}
        sizes={sizes}
        width={size}
        height={size}
        className={className}
      />
    );
  }
  const initials = artistInitials(displayName);
  return (
    <span aria-hidden="true" className={monogramClassName} data-len={Math.min(4, initials.length)}>
      <span>{initials}</span>
    </span>
  );
}
