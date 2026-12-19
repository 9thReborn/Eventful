/**
 * Every response uses one of these two shapes, so the frontend (and the tests) always know
 * where to look: `data` on success, `error` on failure.
 */
export interface ApiSuccess<T> {
  data: T;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/**
 * `type`, not `interface`, on purpose: the cache only accepts JSON-safe values (see
 * lib/cache.ts), and TypeScript treats a type alias of plain fields as JSON-safe, while it
 * refuses an `interface` (interfaces can be extended later, so TS can't promise they stay
 * JSON-only).
 */
export type PageMeta = { page: number; limit: number; total: number; totalPages: number };
export type Paginated<T> = { items: T[]; meta: PageMeta };
