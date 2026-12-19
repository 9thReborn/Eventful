import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { z } from "zod";

/** Which parts of a request a handler wants validated. Every part is optional. */
export interface RequestSchemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

/**
 * "What does part K look like after validation, given schemas S?"
 *  - `S extends Record<K, infer T extends z.ZodType>` asks: does S have a schema at key K?
 *    If so, `infer T` captures that schema's type...
 *  - ...and z.output<T> is the parsed data type (after trim, coerce, defaults).
 *  - If S has no schema at K, the part is `undefined`, so a handler can't read a body it
 *    never validated.
 * This is a *conditional type*, used here as a type-level if/else.
 */
type Parsed<S extends RequestSchemas, K extends keyof RequestSchemas> =
  S extends Record<K, infer T extends z.ZodType> ? z.output<T> : undefined;

export interface Validated<S extends RequestSchemas> {
  body: Parsed<S, "body">;
  query: Parsed<S, "query">;
  params: Parsed<S, "params">;
}

/** A normal Express Request, plus `valid` holding the parsed, typed input. */
export type ValidatedRequest<S extends RequestSchemas> = Request & {
  valid: Validated<S>;
};

type ValidatedHandler<S extends RequestSchemas> = (
  req: ValidatedRequest<S>,
  res: Response,
  next: NextFunction,
) => unknown;

/**
 * Wraps a handler so its input is validated first, and types `req.valid` from the schemas you pass.
 *
 *   export const register = validated({ body: RegisterSchema }, async (req, res) => {
 *     req.valid.body.email;   // string, already trimmed and lowercased
 *     req.valid.query;        // undefined: no query schema was given
 *   });
 *
 * Why a wrapper instead of a separate validate() middleware in the route?
 * With a separate middleware, the controller has to declare its body type itself, and nothing
 * checks that the declaration matches the schema the route actually used. Here the generic S is
 * *inferred from the argument*, so the handler's types come from the same schema object that
 * did the validation. They can't drift apart.
 *
 * Why `req.valid` instead of overwriting req.body / req.query?
 * In Express 5, req.query is a getter and can't be reassigned. A separate property also makes it
 * obvious in the handler which data has been validated.
 */
export function validated<S extends RequestSchemas>(
  schemas: S,
  handler: ValidatedHandler<S>,
): RequestHandler {
  return (req, res, next) => {
    // .parse() throws a ZodError on bad input. Express 5 passes it to errorHandler, which
    // already turns ZodErrors into a 400 listing each invalid field.
    const valid = {
      body: schemas.body?.parse(req.body),
      query: schemas.query?.parse(req.query),
      params: schemas.params?.parse(req.params),
    } as Validated<S>;
    // ^ The one cast in this file. At runtime `valid` really does match Validated<S> (we parsed
    //   exactly the parts S has), but TS can't follow a conditional type through optional
    //   chaining. A cast inside one small, tested helper is acceptable; casts spread across
    //   controllers are not.

    const validatedReq = Object.assign(req, { valid });
    return handler(validatedReq, res, next);
  };
}
