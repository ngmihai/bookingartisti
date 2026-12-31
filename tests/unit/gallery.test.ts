import { expect, test } from "vitest";
import { galleryChangeSchema, youtubeVideo } from "../../src/gallery-schema";

const id = "Demo1234_-0";
const canonical = `https://www.youtube.com/watch?v=${id}`;

test.each([
  `https://youtu.be/${id}?si=discard`,
  `https://www.youtube.com/watch?list=unused&v=${id}&t=50`,
  `https://youtube.com/shorts/${id}`,
  `https://m.youtube.com/live/${id}#share`,
  `https://www.youtube.com/embed/${id}`,
])("gallery stores a canonical video without tracking or playback parameters (%s)", (url) => {
  expect(galleryChangeSchema.parse({ action: "video", url })).toEqual({
    action: "video",
    url: canonical,
    alt: "",
  });
});

test.each([
  "https://www.youtube.com/@artist",
  "https://www.youtube.com/playlist?list=123",
  "https://www.youtube.com/watch?v=short",
  `https://www.youtube.com.example.invalid/watch?v=${id}`,
  `https://www.youtube.com/redirect?v=${id}`,
  `https://user@youtu.be/${id}`,
  `http://youtu.be/${id}`,
  `https://youtu.be/${id}/other`,
])("gallery rejects non-video or unsafe links (%s)", (url) => {
  expect(youtubeVideo.safeParse(url).success).toBe(false);
});
