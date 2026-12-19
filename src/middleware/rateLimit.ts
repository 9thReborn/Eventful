import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import { redis } from "../lib/redis";
import { AppError } from "../utils/AppError";

interface RateLimiterOptions {
  /** Unique per limiter: each one keeps its own counters (Redis key prefix). */
  name: string;
  windowMs: number;
  limit: number;
}

/**
 * Builds a per-IP rate limiter.
 *
 * Why Redis as the store: the default store keeps counters in this process's memory. On a
 * restart they reset, and with two instances each one counts separately, so a client gets
 * double the limit. Redis gives every instance one shared count. Without REDIS_URL it falls
 * back to memory, which is fine for development and tests.
 */
export function createRateLimiter({
  name,
  windowMs,
  limit,
}: RateLimiterOptions): RequestHandler {
  const client = redis; // a local const so TS keeps the "not null" narrowing inside the closure below

  return rateLimit({
    windowMs,
    limit,
    // Sends the standard `RateLimit` / `RateLimit-Policy` headers, so clients can see how many
    // requests they have left, plus `Retry-After` on 429s.
    standardHeaders: "draft-8",
    legacyHeaders: false,
    store: client
      ? new RedisStore({
          prefix: `eventful:rl:${name}:`,
          // rate-limit-redis sends raw commands like ["INCR", key]. ioredis's `call` returns
          // Promise<unknown>; the cast is the library boundary, where both sides agree the reply
          // is a Redis value.
          sendCommand: (command: string, ...args: string[]) =>
            client.call(command, ...args) as Promise<RedisReply>,
        })
      : undefined,
    // If Redis is down, let requests through rather than rejecting everyone (fail open).
    // Trade-off: during an outage there's no rate limiting, but the API stays usable.
    passOnStoreError: true,
    // Use our error format ({ error: { code, message } }) instead of the library's plain text.
    handler: (_req, _res, next) => next(AppError.tooManyRequests()),
  });
}
