import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env";
import { healthRouter } from "./modules/health/health.router";
import { authRouter } from "./modules/auth/auth.router";
import { errorHandler, notFound } from "./middleware/errorHandler";

/**
 * A factory function, not a module-level `app` singleton: each call builds a fresh app.
 * Tests get a clean instance without opening a port, and later steps can pass dependencies in
 * (e.g. a fake Paystack client) without changing how the app is put together.
 */
export function createApp(): Express {
  const app = express();

  app.use(helmet()); // security headers; also removes X-Powered-By
  app.use(cors({ origin: env.CORS_ORIGIN }));

  // NOTE for step 4: the Paystack webhook must be mounted ABOVE this line. Signature verification
  // needs the exact raw bytes Paystack sent, and express.json() replaces them with a parsed object.
  app.use(express.json({ limit: '100kb' }));

  app.use('/health', healthRouter);
  app.use('/api/v1/auth', authRouter); 

  app.use(notFound);
  app.use(errorHandler); // must be registered last
  return app;
}