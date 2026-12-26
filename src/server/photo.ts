import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { del, get, put } from "@vercel/blob";
import sharp from "sharp";
import { maxPhotoBytes, photoTypes } from "../artist-schema";
import { localDemo } from "./config";

export async function preparePhoto(file: File, mode: "profile" | "gallery" | "avatar" = "avatar") {
  if (!file.size || file.size > maxPhotoBytes || !photoTypes.includes(file.type)) return null;
  try {
    const image = sharp(await file.arrayBuffer(), { limitInputPixels: 20_000_000, failOn: "warning" });
    const meta = await image.metadata();
    if (`image/${meta.format}` !== file.type || (meta.pages ?? 1) !== 1) return null;
    // Apply EXIF orientation before cropping. Sharp strips metadata on output.
    const size = mode === "gallery" ? 1600 : mode === "profile" ? 1024 : 512;
    return await image.autoOrient().resize(size,size,{fit:mode==="gallery"?"inside":"cover",withoutEnlargement:true})
      .webp({quality:85}).toBuffer();
  } catch {
    return null;
  }
}

const directory = path.join(process.cwd(), ".local-media");

function assertKey(key: string) {
  if (!/^[a-f0-9-]{36}\.webp$/.test(key)) throw new Error("Invalid storage key");
}

export async function storePhoto(photo: Buffer) {
  const key = `${crypto.randomUUID()}.webp`;
  if (localDemo()) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(path.join(directory, key), photo, { flag: "wx", mode: 0o600 });
  } else {
    await put(key, photo, { access: "private", contentType: "image/webp", addRandomSuffix: false });
  }
  return key;
}

export async function readPhoto(key: string) {
  assertKey(key);
  if (localDemo()) return readFile(path.join(directory, key));
  const result = await get(key, { access: "private" });
  if (result?.statusCode !== 200) return null;
  return Buffer.from(await new Response(result.stream).arrayBuffer());
}

export async function removePhoto(key: string) {
  assertKey(key);
  if (localDemo()) await unlink(path.join(directory, key));
  else await del(key);
}
