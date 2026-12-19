import { Redis } from "ioredis";
import { env } from "../config/env";

/**
 * One shared Redis connection for the whole process, or `null` when REDIS_URL isn't set.
 * The type `Redis | null` forces every user (cache, rate limiter) to handle "no Redis".
 *
 * maxRetriesPerRequest: if Redis goes down, a command gives up after 2 retries instead of
 * waiting forever, so a request falls back to MongoDB rather than hanging.
 */
export const redis: Redis | null = env.REDIS_URL
  ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 })
  : null;

// Without an 'error' listener, a Redis outage would be an unhandled error event and crash the
// process. Logging it keeps the API up (the cache fails open, see lib/cache.ts).
redis?.on("error", (err: Error) =>
  console.error(`Redis error: ${err.message}`),
);

export async function disconnectRedis(): Promise<void> {
  await redis?.quit();
}
