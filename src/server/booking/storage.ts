import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { del, get, put } from "@vercel/blob";
import { localDemo } from "../config";

const directory = path.join(process.cwd(), ".local-media", "contracts");

function assertContractKey(key: string) {
  if (!/^contracts\/[a-f0-9-]{36}\.pdf$/.test(key)) throw new Error("Invalid contract storage key");
}

function localPath(key: string) {
  return path.join(directory, key.slice("contracts/".length));
}

export async function storeContractPdf(pdf: Buffer) {
  const key = `contracts/${crypto.randomUUID()}.pdf`;
  if (localDemo() || process.env.NODE_ENV === "test") {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(localPath(key), pdf, { flag: "wx", mode: 0o600 });
  } else {
    await put(key, pdf, { access: "private", contentType: "application/pdf", addRandomSuffix: false });
  }
  return key;
}

export async function readContractPdf(key: string) {
  assertContractKey(key);
  if (localDemo() || process.env.NODE_ENV === "test") {
    try {
      return await readFile(localPath(key));
    } catch {
      return null;
    }
  }
  const result = await get(key, { access: "private" });
  if (result?.statusCode !== 200) return null;
  return Buffer.from(await new Response(result.stream).arrayBuffer());
}

export async function removeContractPdf(key: string) {
  assertContractKey(key);
  if (localDemo() || process.env.NODE_ENV === "test") {
    await unlink(localPath(key)).catch(() => {});
  } else {
    await del(key);
  }
}
