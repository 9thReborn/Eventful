import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/AppError";
import type { ApiErrorBody } from "../types/api";

/** Runs after all routes: nothing matched, so return 404. */
export const notFound: RequestHandler = (req) => {
  // Express 5 sends synchronous throws AND rejected promises to the error handler,
  // so no next(err) and no asyncHandler wrapper needed.
  throw AppError.notFound(`Route ${req.method} ${req.originalUrl} not found`);
};

/**
 * Express's body parser throws errors with a `type` field (e.g. 'entity.parse.failed').
 * `err is ...` makes this a *type predicate*: inside `if (isBodyParserError(err))` TypeScript
 * narrows `err` from `unknown` to this shape, without any `as` cast.
 */
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return typeof err === 'object' && err !== null && 'type' in err && 'status' in err;
}

// Express types `err` as `any`. Declaring it `unknown` makes us narrow before using it,
// so we never assume an error has a `.statusCode` it may not have.
export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
  let status = 500;
  let body: ApiErrorBody = { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } };

  if (err instanceof AppError) {
    status = err.statusCode;
    body = { error: { code: err.code, message: err.message, details: err.details } };
  } else if (err instanceof ZodError) {
    status = 400;
    body = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  } else if (isBodyParserError(err)) {
    status = err.status;
    body = {
      error: {
        code: err.type === 'entity.parse.failed' ? 'MALFORMED_JSON' : 'BAD_REQUEST',
        message: err.type === 'entity.parse.failed' ? 'Request body is not valid JSON' : 'Bad request',
      },
    };
  }

  // Log real bugs for us. The client still only sees the generic 500 message.
  if (status >= 500) console.error(err);

  res.status(status).json(body);
};