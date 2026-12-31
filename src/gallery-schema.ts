import { z } from "zod";
import { maxPhotoBytes } from "./artist-schema";

export const maxGalleryPhotos = 6;
export const maxGalleryVideos = 3;

const hosts = new Set(["www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com"]);

// Keep only the video ID. Channel URLs, external redirects and tracking
// parameters must never become public gallery links.
export const youtubeVideo = z
  .string()
  .trim()
  .max(2048)
  .transform((value, ctx) => {
    if (URL.canParse(value)) {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password && !url.port) {
        let id: string | null | undefined;
        if (url.hostname === "youtu.be") id = url.pathname.slice(1);
        else if (hosts.has(url.hostname)) {
          id =
            url.pathname === "/watch"
              ? url.searchParams.get("v")
              : /^\/(?:shorts|embed|live)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
        }
        if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return `https://www.youtube.com/watch?v=${id}`;
      }
    }
    ctx.addIssue({ code: "custom", message: "invalidVideo" });
    return z.NEVER;
  });

export const galleryChangeSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    file: z.file().min(1).max(maxPhotoBytes),
    alt: z.string().trim().min(1).max(250),
  }),
  z.object({ action: z.literal("video"), url: youtubeVideo, alt: z.string().trim().max(120).default("") }),
  z.object({ action: z.enum(["first", "up", "down", "remove"]), mediaId: z.uuid() }),
]);

export type GalleryChange = z.input<typeof galleryChangeSchema>;
export type GalleryItem = { id: string; alt: string | null; url: string | null };
