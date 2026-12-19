import type { NextFunction, Request, Response } from "express";
import { z, ZodError } from "zod";
import { validated } from "../../src/middleware/validate";

const Body = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  age: z.coerce.number(),
});

describe("validated()", () => {
  it("passes parsed (transformed) data to the handler as req.valid", () => {
    let seen: unknown;
    const handler = validated({ body: Body }, (req) => {
      seen = req.valid.body;
    });
    handler(
      { body: { email: "  ADA@Example.com ", age: "36" } } as Request,
      {} as Response,
      jest.fn(),
    );
    expect(seen).toEqual({ email: "ada@example.com", age: 36 });
  });

  it("throws a ZodError (-> 400 via errorHandler) and never calls the handler on bad input", () => {
    const inner = jest.fn();
    const handler = validated({ body: Body }, inner);
    expect(() =>
      handler(
        { body: { email: "nope" } } as Request,
        {} as Response,
        jest.fn() as NextFunction,
      ),
    ).toThrow(ZodError);
    expect(inner).not.toHaveBeenCalled();
  });
});

/**
 * Type-level tests. Jest doesn't check these (it only transpiles), but `npm run typecheck` does.
 * `@ts-expect-error` says "the next line MUST be a type error": if validated() ever stopped
 * catching these mistakes, the directive itself would become the error and the check would fail.
 */
validated({ body: Body }, (req) => {
  const email: string = req.valid.body.email;
  const age: number = req.valid.body.age;
  // @ts-expect-error: no query schema was given, so req.valid.query is `undefined`
  req.valid.query.page;
  // @ts-expect-error: the body has no `password` field
  req.valid.body.password;
  void email;
  void age;
});
