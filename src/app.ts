import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env";
import { healthRouter } from "./modules/health/health.router";
import { authRouter } from "./modules/auth/auth.router";
import { eventsRouter } from "./modules/events/events.router";
import { errorHandler, notFound } from "./middleware/errorHandler";
import { createRateLimiter } from "./middleware/rateLimit";

/**
 * A factory function, not a module-level `app` singleton: each call builds a fresh app.
 * Tests get a clean instance without opening a port, and later steps can pass dependencies in
 * (e.g. a fake Paystack client) without changing how the app is put together.
 */
export function createApp(): Express {
  const app = express();

  // Behind Render's proxy, req.ip would be the proxy's address for every request. This tells
  // Express how many proxy hops to trust when reading X-Forwarded-For, so req.ip (which the
  // rate limiter counts by) is the real client. 0 locally, 1 on Render.
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(helmet()); // security headers; also removes X-Powered-By
  app.use(cors({ origin: env.CORS_ORIGIN }));

  // NOTE for step 4: the Paystack webhook must be mounted ABOVE this line. Signature verification
  // needs the exact raw bytes Paystack sent, and express.json() replaces them with a parsed object.
  app.use(express.json({ limit: "100kb" }));

  app.use("/health", healthRouter);
  
  // A broad limit on the whole API; the auth routes add a much stricter one of their own.
  // Created inside createApp, so each app (and each test) gets fresh counters.
  app.use(
    "/api",
    createRateLimiter({
      name: "api",
      windowMs: 60_000,
      limit: env.RATE_LIMIT_API_PER_MINUTE,
    }),
  );
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/events", eventsRouter);

  app.use(notFound);
  app.use(errorHandler); // must be registered last
  return app;
}