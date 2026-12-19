import { redis } from "./redis";

/**
 * Any value that survives JSON.stringify -> JSON.parse unchanged.
 * A *recursive type alias*: it refers to itself (arrays and objects of JsonValue).
 *
 * Why it matters: a cache stores strings. A `Date` goes in as a Date and comes back out as an
 * ISO string, but a `cached<T>()` that blindly returned `T` would still claim it's a Date, and
 * TypeScript would believe it. Constraining T to JsonValue turns that runtime bug into a
 * compile error: you can only cache things that come back exactly as they went in.
 */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/**
 * The few operations the app needs. Services depend on this interface, not on Redis.
 * Two implementations: Redis in dev/production, an in-memory Map for tests or when REDIS_URL
 * isn't set. This is dependency inversion: high-level code relies on an abstraction, and the
 * concrete choice is made in one place (the bottom of this file).
 */
export interface Cache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  /** Atomically adds 1 and returns the new value (used for cache "versions", see events.service). */
  incr(key: string): Promise<number>;
}

const PREFIX = "eventful:"; // so we never collide with other apps sharing the same Redis

export class RedisCache implements Cache {
  // `implements Cache`: the compiler checks this class really has every method of the interface.
  constructor(private readonly client: NonNullable<typeof redis>) {}

  async get(key: string) {
    return this.client.get(PREFIX + key);
  }
  async set(key: string, value: string, ttlSeconds: number) {
    await this.client.set(PREFIX + key, value, "EX", ttlSeconds); // EX = expire after N seconds
  }
  async del(...keys: string[]) {
    if (keys.length > 0) await this.client.del(...keys.map((k) => PREFIX + k));
  }
  async incr(key: string) {
    return this.client.incr(PREFIX + key);
  }
}

export class MemoryCache implements Cache {
  private store = new Map<string, { value: string; expiresAt: number }>();

  async get(key: string) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key); // expired: delete lazily when read, like Redis does
      return null;
    }
    return entry.value;
  }
  async set(key: string, value: string, ttlSeconds: number) {
    this.store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }
  async del(...keys: string[]) {
    for (const key of keys) this.store.delete(key);
  }
  async incr(key: string) {
    const next = Number((await this.get(key)) ?? 0) + 1;
    this.store.set(key, { value: String(next), expiresAt: Infinity });
    return next;
  }
  /** Tests only: wipe everything between tests. */
  clear() {
    this.store.clear();
  }
}

/** The one place that decides which implementation the app uses. */
export const cache: Cache = redis ? new RedisCache(redis) : new MemoryCache();
export const cacheBackend: "redis" | "memory" = redis ? "redis" : "memory";

/**
 * Cache-aside ("lazy loading"): return the cached value if present; otherwise run `load`
 * (the real DB query), store its result, and return it.
 *
 *   const event = await cached(`events:detail:${id}`, 300, () => loadEventFromDb(id));
 *
 * T is *inferred* from load's return type, so callers never write it. `T extends JsonValue`
 * rejects anything that wouldn't survive the JSON round-trip (Dates, Mongoose documents...).
 *
 * The cache fails OPEN: if Redis errors, we log and fall through to MongoDB. A cache is an
 * optimisation; it must never be the reason a request fails.
 *
 * `store` defaults to the app's cache but can be swapped, so tests can pass a failing fake.
 */
export async function cached<T extends JsonValue>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
  store: Cache = cache,
): Promise<T> {
  try {
    const hit = await store.get(key);
    // The one cast: JSON.parse returns `any`. It's safe because only this function writes
    // to these keys, and it only ever writes a JSON-serialised T.
    if (hit !== null) return JSON.parse(hit) as T;
  } catch (err) {
    console.warn(`cache read failed for ${key}:`, (err as Error).message);
  }

  const value = await load();

  try {
    await store.set(key, JSON.stringify(value), ttlSeconds);
  } catch (err) {
    console.warn(`cache write failed for ${key}:`, (err as Error).message);
  }
  return value;
}

/**
 * Invalidation helpers, also failing open. If deleting a key fails, users may see data up to
 * one TTL old; that's acceptable, failing the write that triggered it isn't.
 */
export async function invalidate(
  keys: string[],
  store: Cache = cache,
): Promise<void> {
  try {
    await store.del(...keys);
  } catch (err) {
    console.warn("cache invalidation failed:", (err as Error).message);
  }
}

export async function bumpVersion(
  key: string,
  store: Cache = cache,
): Promise<void> {
  try {
    await store.incr(key);
  } catch (err) {
    console.warn(
      `cache version bump failed for ${key}:`,
      (err as Error).message,
    );
  }
}

export async function readVersion(
  key: string,
  store: Cache = cache,
): Promise<string> {
  try {
    return (await store.get(key)) ?? "0";
  } catch {
    return "0";
  }
}
