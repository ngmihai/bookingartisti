import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { rateLimitBuckets } from "./db/schema";
import { localDemo } from "./config";

export function requestAddress(headers: Pick<Headers, "get">) {
  // Only accept forwarded client addresses from the configured ingress.
  const source = process.env.VERCEL ? "x-vercel-forwarded-for" : process.env.TRUSTED_IP_HEADER;
  return source ? headers.get(source)?.split(",")[0]?.trim() || "unknown" : "unknown";
}

export async function consumeLimit(operation: string, subject:string, limit:number, seconds:number) {
  const key = process.env.BETTER_AUTH_SECRET || (localDemo() || process.env.NODE_ENV==="test" ? "test" : "");
  const now=Date.now();
  const start=Math.floor(now/(seconds*1000))*seconds*1000;
  const expiresAt=new Date(start+seconds*1000);
  const retryAfterSeconds=Math.ceil((expiresAt.getTime()-now)/1000);
  if (!key) return {allowed:false,retryAfterSeconds};
  const identifier=createHmac("sha256",key).update(operation+":"+subject).digest("hex");
  try {
    const [row]=await getDb().insert(rateLimitBuckets).values({
      operation,identifier,windowStart:new Date(start),count:1,expiresAt,
    }).onConflictDoUpdate({
      target:[rateLimitBuckets.identifier,rateLimitBuckets.operation,rateLimitBuckets.windowStart],
      set:{count:sql`${rateLimitBuckets.count}+1`},
      setWhere:sql`${rateLimitBuckets.count}<${limit}`,
    }).returning({count:rateLimitBuckets.count});
    return {allowed:!!row,retryAfterSeconds};
  } catch {return {allowed:false,retryAfterSeconds};}
}

type Bucket = {
  timestamps: number[];
};

const MAX_BUCKETS = 5000;
const globalStore = globalThis as typeof globalThis & { __baRateLimit?: Map<string, Bucket> };

function getStore(): Map<string, Bucket> {
  return globalStore.__baRateLimit ??= new Map<string, Bucket>();
}

export type RateLimitOptions = {
  limit: number;
  windowMs: number;
  now?: number;
};

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

export function checkRateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const store = getStore();
  const now = options.now ?? Date.now();
  const cutoff = now - options.windowMs;

  let bucket = store.get(key);
  if (!bucket) {
    if (store.size >= MAX_BUCKETS) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
    bucket = { timestamps: [] };
    store.set(key, bucket);
  } else {
    // Refresh insertion order for simple LRU eviction.
    store.delete(key);
    store.set(key, bucket);
  }

  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

  if (bucket.timestamps.length >= options.limit) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  bucket.timestamps.push(now);
  return {
    allowed: true,
    remaining: Math.max(0, options.limit - bucket.timestamps.length),
    retryAfterSeconds: 0,
  };
}

export function resetRateLimitStore() {
  getStore().clear();
}
