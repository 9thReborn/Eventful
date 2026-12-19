import express from "express";
import request from "supertest";
import { errorHandler } from "../../src/middleware/errorHandler";
import { createRateLimiter } from "../../src/middleware/rateLimit";

// A tiny app with a limit of 2, to test the limiter on its own.
function appWithLimit(limit: number) {
  const app = express();
  app.use(createRateLimiter({ name: "test", windowMs: 60_000, limit }));
  app.get("/", (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

describe("createRateLimiter", () => {
  it("allows requests up to the limit, then returns 429 in our error format", async () => {
    const app = appWithLimit(2);
    expect((await request(app).get("/")).status).toBe(200);
    expect((await request(app).get("/")).status).toBe(200);

    const blocked = await request(app).get("/");
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: {
        code: "TOO_MANY_REQUESTS",
        message: expect.any(String),
        details: undefined,
      },
    });
  });

  it("tells clients their remaining budget with standard RateLimit headers", async () => {
    const res = await request(appWithLimit(5)).get("/");
    expect(res.headers["ratelimit-policy"]).toBeDefined();
    // Draft-8 format: r = requests remaining, t = seconds until the window resets.
    expect(res.headers["ratelimit"]).toMatch(/r=4/);
  });
});
