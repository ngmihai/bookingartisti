import {
  createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual,
} from "node:crypto";
import { localDemo, publicOrigin } from "../config";

export type EncryptedPayload = { ciphertext: string; iv: string; tag: string };

const refAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function hashToken(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

export function sha256Hex(content: Buffer | Uint8Array | string) {
  return createHash("sha256").update(content).digest("hex");
}

export function generateToken() {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: hashToken(raw) };
}

export function generateBookingReference() {
  const bytes = randomBytes(8);
  let suffix = "";
  for (const byte of bytes) suffix += refAlphabet[byte % refAlphabet.length];
  return `BA-${suffix}`;
}

function encryptionKey(): Buffer {
  const raw = process.env.CONTRACT_ENCRYPTION_KEY?.trim();
  if (raw) {
    if (/^[a-f0-9]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
    const decoded = Buffer.from(raw, "base64");
    if (decoded.length === 32) return decoded;
    throw new Error("CONTRACT_ENCRYPTION_KEY must be 32 bytes (64 hex chars or 32-byte base64).");
  }
  if (localDemo() || process.env.NODE_ENV === "test") {
    const fallback = process.env.BETTER_AUTH_SECRET || "local-demo-contract-encryption-fallback";
    return createHash("sha256").update(`contract-key:${fallback}`).digest();
  }
  throw new Error("Set CONTRACT_ENCRYPTION_KEY for encrypting sensitive contract fields.");
}

function downloadSigningKey(): Buffer {
  return createHash("sha256").update("pdf-download:").update(encryptionKey()).digest();
}

export function encryptSensitive(data: Record<string, string>): EncryptedPayload {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
  };
}

export function decryptSensitive(payload: EncryptedPayload): Record<string, string> {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(payload.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
  const parsed: unknown = JSON.parse(decrypted);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid decrypted sensitive payload.");
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === "string") result[key] = value;
  }
  return result;
}

export function signContractDownload(contractId: string, ttlSeconds = 300, now = Date.now()) {
  const exp = String(Math.floor(now / 1000) + ttlSeconds);
  const sig = createHmac("sha256", downloadSigningKey()).update(`${contractId}:${exp}`).digest("base64url");
  const path = `/api/v1/contracts/${contractId}/pdf?exp=${exp}&sig=${sig}`;
  return { exp, sig, path, url: new URL(path, publicOrigin()).href };
}

export function verifyContractDownload(contractId: string, exp: string, sig: string, now = Date.now()) {
  if (!/^\d{10,13}$/.test(exp) || !/^[A-Za-z0-9_-]{32,64}$/.test(sig)) return false;
  if (Number(exp) * 1000 <= now) return false;
  const expected = createHmac("sha256", downloadSigningKey()).update(`${contractId}:${exp}`).digest("base64url");
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
}

// The nonce alone grants no access. Regenerate the same token for a retry without
// writing the bearer URL or secret to persistent storage.
export function deliveryToken(nonce = randomBytes(32).toString("base64url")) {
  const key = process.env.MAIL_LINK_SECRET || (localDemo() || process.env.NODE_ENV === "test"
    ? "isolated-local-booking-delivery-key" : undefined);
  if (!key || key.length < 32) throw new Error("Missing mail link secret");
  const raw = createHmac("sha256", key).update("mail-link-v1:" + nonce).digest("base64url");
  return { nonce, raw, hash: hashToken(raw) };
}
