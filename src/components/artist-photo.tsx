"use client";

import Image, { type ImageLoaderProps } from "next/image";

export function photoLoader({ src, width }: ImageLoaderProps) {
  return `${src}?w=${width <= 128 ? 128 : width <= 256 ? 256 : 512}`;
}

export function ArtistAvatar({
  photoId, alt, displayName, size, className, monogramClassName,
}: {
  photoId: string | null;
  alt: string | null;
  displayName: string;
  size: number;
  className: string;
  monogramClassName: string;
}) {
  if (photoId) {
    return (
      <Image
        src={`/api/v1/photos/${photoId}`}
        loader={photoLoader}
        alt={alt ?? ""}
        width={size}
        height={size}
        className={className}
      />
    );
  }
  return <span aria-hidden="true" className={monogramClassName}>{displayName.slice(0, 1)}</span>;
}
