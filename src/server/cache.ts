import { Redis } from '@upstash/redis';

interface MemoryCacheEntry {
  expiresAt: number;
  value: string;
}

interface MemoryRateEntry {
  count: number;
  resetAt: number;
}

const memoryCache = new Map<string, MemoryCacheEntry>();
const memoryRates = new Map<string, MemoryRateEntry>();

let redisClient: Redis | null = null;
let redisSignature = '';

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
}

export function isRedisConfigured(): boolean {
  const url = cleanEnv(process.env.UPSTASH_REDIS_REST_URL);
  const token = cleanEnv(process.env.UPSTASH_REDIS_REST_TOKEN);
  return Boolean(url && token && url.startsWith('https://'));
}

function getRedisClient(): Redis | null {
  const url = cleanEnv(process.env.UPSTASH_REDIS_REST_URL);
  const token = cleanEnv(process.env.UPSTASH_REDIS_REST_TOKEN);
  if (!url || !token || !url.startsWith('https://')) {
    return null;
  }
  const signature = `${url}|${token}`;
  if (!redisClient || redisSignature !== signature) {
    redisClient = new Redis({ url, token });
    redisSignature = signature;
  }
  return redisClient;
}

export async function getCachedJson<T>(key: string): Promise<T | null> {
  const redis = getRedisClient();
  if (redis) {
    try {
      const value = await redis.get<T>(key);
      if (value !== null && value !== undefined) {
        return value;
      }
      return null;
    } catch (err) {
      console.error('[Redis Cache Read Warning]', err instanceof Error ? err.message : err);
    }
  }

  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    memoryCache.delete(key);
    return null;
  }
  try {
    return JSON.parse(entry.value) as T;
  } catch {
    return null;
  }
}

export async function setCachedJson<T>(key: string, value: T, ttlSeconds = 60): Promise<void> {
  const serialized = JSON.stringify(value);
  memoryCache.set(key, {
    expiresAt: Date.now() + ttlSeconds * 1000,
    value: serialized,
  });

  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(key, serialized, { ex: ttlSeconds });
    } catch (err) {
      console.error('[Redis Cache Write Warning]', err instanceof Error ? err.message : err);
    }
  }
}

export async function deleteCacheKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  for (const key of keys) {
    memoryCache.delete(key);
  }
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(...keys);
    } catch (err) {
      console.error('[Redis Cache Delete Warning]', err instanceof Error ? err.message : err);
    }
  }
}

export async function incrementRateLimit(
  bucketKey: string,
  windowSeconds: number,
  maxRequests: number
): Promise<{ allowed: boolean; count: number }> {
  const redis = getRedisClient();
  if (redis) {
    try {
      const count = await redis.incr(bucketKey);
      if (count === 1) {
        await redis.expire(bucketKey, windowSeconds);
      }
      return { allowed: count <= maxRequests, count };
    } catch (err) {
      console.error('[Redis RateLimit Warning]', err instanceof Error ? err.message : err);
    }
  }

  const now = Date.now();
  const entry = memoryRates.get(bucketKey);
  if (!entry || entry.resetAt <= now) {
    memoryRates.set(bucketKey, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, count: 1 };
  }
  entry.count += 1;
  return { allowed: entry.count <= maxRequests, count: entry.count };
}
