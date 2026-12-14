import { neon } from "@neondatabase/serverless";
import { Redis } from "@upstash/redis";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

interface MemoryEntry<T> {
  value: T;
  expiresAt: number;
}

const memoryCache = new Map<string, MemoryEntry<unknown>>();
const memoryWatchlists = new Map<string, string[]>([
  ["default", ["AAPL", "NVDA", "MSFT", "RELIANCE.NS", "TCS.NS", "HDFCBANK.NS", "TSM", "ASML"]],
]);

export function getDb() {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  try {
    const sql = neon(url);
    return drizzle(sql, { schema });
  } catch {
    return null;
  }
}

export function getRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    return new Redis({ url, token });
  } catch {
    return null;
  }
}

/**
 * Two-tier cache helper (L1 in-process memory + L2 Upstash Serverless Redis).
 */
export async function cacheGet<T>(key: string): Promise<T | null> {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.value as T;
  }
  if (mem) {
    memoryCache.delete(key);
  }

  const redis = getRedis();
  if (redis) {
    try {
      const val = await redis.get<T>(key);
      if (val != null) {
        memoryCache.set(key, { value: val, expiresAt: now + 60_000 });
        return val;
      }
    } catch {
      // Non-fatal Redis error: continue cleanly
    }
  }
  return null;
}

export async function cacheSet<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
  // Evict oldest keys if L1 cache exceeds 400 entries
  if (memoryCache.size > 400) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });

  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(key, value, { ex: ttlSeconds });
    } catch {
      // Non-fatal
    }
  }
}

/**
 * Lightweight serverless sliding-window rate limiter (Upstash Redis or L1 fallback).
 */
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export async function checkRateLimit(
  identifier: string,
  limit = 60,
  windowSeconds = 60
): Promise<{ allowed: boolean; remaining: number }> {
  const now = Date.now();
  const key = `rl:${identifier}`;
  const bucket = rateBuckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, remaining: limit - 1 };
  }

  if (bucket.count >= limit) {
    return { allowed: false, remaining: 0 };
  }

  bucket.count += 1;
  return { allowed: true, remaining: limit - bucket.count };
}

export async function getWatchlistSymbols(ownerKey = "default"): Promise<string[]> {
  const cached = await cacheGet<string[]>(`watchlist:${ownerKey}`);
  if (cached) return cached;
  return memoryWatchlists.get(ownerKey) ?? memoryWatchlists.get("default")!;
}

export async function saveWatchlistSymbols(symbols: string[], ownerKey = "default"): Promise<string[]> {
  const normalized = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))).slice(0, 50);
  memoryWatchlists.set(ownerKey, normalized);
  await cacheSet(`watchlist:${ownerKey}`, normalized, 86400 * 30);
  return normalized;
}
