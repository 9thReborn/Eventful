import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { errorHandler } from "../../src/middleware/errorHandler";
import { AppError } from "../../src/utils/AppError";

/**
 * A minimal fake Response. We only use status() and json(), so we build just those
 * and cast once: `as unknown as Response` tells TS "trust me, this is enough for the test".
 * Going through `unknown` first is required because our object shares too little with Response
 * for a direct cast.
 */
function mockRes() {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

function run(err: unknown) {
  const res = mockRes();
  errorHandler(
    err,
    {} as Request,
    res as unknown as Response,
    jest.fn() as NextFunction,
  );
  return res;
}

describe("errorHandler", () => {
  it("uses the status and message of an AppError", () => {
    const res = run(AppError.conflict("Already registered"));
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      error: {
        code: "CONFLICT",
        message: "Already registered",
        details: undefined,
      },
    });
  });

  it("turns a ZodError into a 400 listing each invalid field", () => {
    const result = z.object({ email: z.email() }).safeParse({ email: "nope" });
    if (result.success) throw new Error("expected validation to fail"); // also narrows `result` for TS
    const res = run(result.error);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0]?.[0]).toMatchObject({
      error: { code: "VALIDATION_ERROR", details: [{ path: "email" }] },
    });
  });

  it("hides the message of unexpected errors behind a generic 500", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const res = run(new Error("db password is hunter2"));
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: { code: "INTERNAL_ERROR", message: "Internal server error" },
    });
    expect(spy).toHaveBeenCalled(); // ...but we still log it for ourselves
  });
});
