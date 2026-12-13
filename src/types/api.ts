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
