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
