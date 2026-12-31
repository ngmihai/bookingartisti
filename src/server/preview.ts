import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { del, get, put } from "@vercel/blob";
import { maxPreviewBytes } from "../artist-schema";
import { localDemo } from "./config";

export type PreviewMeta = {
  buffer: Buffer;
  ext: "mp3" | "m4a" | "wav" | "ogg" | "webm" | "mp4";
  mime: string;
  kind: "audio_preview" | "video_preview";
};

export function inspectPreviewBuffer(buffer: Buffer, declaredType = ""): PreviewMeta | null {
  if (!buffer.length || buffer.length > maxPreviewBytes) return null;

  // MP3 (ID3 tag or MPEG frame sync)
  if (
    buffer.length >= 3 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) ||
      (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0))
  ) {
    return { buffer, ext: "mp3", mime: "audio/mpeg", kind: "audio_preview" };
  }

  // WAV (RIFF....WAVE)
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    return { buffer, ext: "wav", mime: "audio/wav", kind: "audio_preview" };
  }

  // OGG (OggS)
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString("ascii") === "OggS") {
    return { buffer, ext: "ogg", mime: "audio/ogg", kind: "audio_preview" };
  }

  // ISO BMFF (M4A / MP4)
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (brand === "M4A " || brand === "M4B " || (brand === "mp42" && declaredType.startsWith("audio/"))) {
      return { buffer, ext: "m4a", mime: "audio/mp4", kind: "audio_preview" };
    }
    if (["isom", "mp41", "mp42", "avc1", "iso2", "M4V ", "qt  "].includes(brand)) {
      if (declaredType.startsWith("audio/")) {
        return { buffer, ext: "m4a", mime: "audio/mp4", kind: "audio_preview" };
      }
      return { buffer, ext: "mp4", mime: "video/mp4", kind: "video_preview" };
    }
    return null;
  }

  // WebM / EBML
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return declaredType.startsWith("audio/")
      ? { buffer, ext: "webm", mime: "audio/webm", kind: "audio_preview" }
      : { buffer, ext: "webm", mime: "video/webm", kind: "video_preview" };
  }

  return null;
}

export async function inspectPreview(file: File): Promise<PreviewMeta | null> {
  if (!file.size || file.size > maxPreviewBytes) return null;
  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    return inspectPreviewBuffer(buffer, file.type);
  } catch {
    return null;
  }
}

const directory = path.join(process.cwd(), ".local-media");
const previewKeyPattern = /^[a-f0-9-]{36}\.(mp3|m4a|wav|ogg|webm|mp4)$/;

function assertKey(key: string) {
  if (!previewKeyPattern.test(key)) throw new Error("Invalid preview storage key");
}

export async function storePreview(buffer: Buffer, ext: PreviewMeta["ext"], mime: string) {
  const key = `${crypto.randomUUID()}.${ext}`;
  if (localDemo()) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(path.join(directory, key), buffer, { flag: "wx", mode: 0o600 });
  } else {
    await put(key, buffer, { access: "private", contentType: mime, addRandomSuffix: false });
  }
  return key;
}

export async function readPreview(key: string) {
  assertKey(key);
  if (localDemo()) return readFile(path.join(directory, key));
  const result = await get(key, { access: "private" });
  if (result?.statusCode !== 200) return null;
  return Buffer.from(await new Response(result.stream).arrayBuffer());
}

export async function removePreview(key: string) {
  assertKey(key);
  if (localDemo()) await unlink(path.join(directory, key));
  else await del(key);
}
