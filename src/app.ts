import path from "node:path";
import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env";
import { healthRouter } from "./modules/health/health.router";
import { authRouter } from "./modules/auth/auth.router";
import { eventsRouter } from "./modules/events/events.router";
import { createPaymentsRouter } from "./modules/payments/payments.router";
import { paystackWebhook } from "./modules/payments/payments.webhook";
import { ticketsRouter } from "./modules/tickets/tickets.router";
import { notificationsRouter } from "./modules/notifications/notifications.router";
import { analyticsRouter } from "./modules/analytics/analytics.router";
import { sharePage } from "./modules/events/share";
import swaggerUi from "swagger-ui-express";
import { buildOpenApiSpec } from "./docs/openapi";
import { PaystackClient, type PaymentGateway } from "./lib/paystack";
import { errorHandler, notFound } from "./middleware/errorHandler";
import { createRateLimiter } from "./middleware/rateLimit";

/** Things the app talks to that tests may want to swap out. */
export interface AppDeps {
  paymentGateway: PaymentGateway;
}

/**
 * A factory function, not a module-level `app` singleton: each call builds a fresh app.
 * Tests get a clean instance without opening a port, and can pass in fakes:
 *   createApp({ paymentGateway: new FakeGateway() })
 * `Partial<AppDeps>` makes every dependency optional; anything not given gets the real thing.
 * This function is the "composition root": the one place where real implementations are chosen.
 */
export function createApp(deps: Partial<AppDeps> = {}): Express {
  const paymentGateway =
    deps.paymentGateway ??
    new PaystackClient(env.PAYSTACK_SECRET_KEY, env.PAYSTACK_BASE_URL);
  const app = express();

  // Behind Render's proxy, req.ip would be the proxy's address for every request. This tells
  // Express how many proxy hops to trust when reading X-Forwarded-For, so req.ip (which the
  // rate limiter counts by) is the real client. 0 locally, 1 on Render.
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(
    helmet({
      // Helmet's default Content-Security-Policy forces every request to HTTPS
      // (upgrade-insecure-requests). That breaks the check-in page when opened over plain http
      // on a phone on your Wi-Fi (http://192.168.x.x:4000). Everything else stays at the
      // default, including "scripts only from this origin" (why checkin.js is a separate file).
      // imgSrc adds https: because event cover images live on other sites (the default only
      // allows this origin and data: URLs, which blocked them on the share page and in the UI).
      contentSecurityPolicy: {
        directives: {
          upgradeInsecureRequests: null,
          imgSrc: ["'self'", "data:", "https:"],
        },
      },
    }),
  ); // security headers; also removes X-Powered-By
  app.use(cors({ origin: env.CORS_ORIGIN }));

  // The Paystack webhook goes BEFORE express.json() and the rate limiter:
  //  - express.raw() keeps the exact bytes Paystack signed. express.json() would replace them
  //    with a parsed object, and the signature could no longer be checked.
  //  - Paystack's retries shouldn't use up the per-IP API budget (the signature is the gatekeeper).
  app.post(
    "/api/v1/payments/webhook",
    express.raw({ type: "application/json", limit: "1mb" }),
    paystackWebhook,
  );

  app.use(express.json({ limit: "100kb" }));

  app.use("/health", healthRouter); // not rate limited: Render polls it

  // Static pages: the door check-in page that ticket QR codes link to. `public/` sits next to
  // `src/` and `dist/`, so "one folder up from this file" finds it in both dev and production.
  const publicDir = path.resolve(__dirname, "..", "public");
  app.get("/checkin", (_req, res) =>
    res.sendFile(path.join(publicDir, "checkin.html")),
  );
  // The web app (a single page). Every /app/... path serves the same HTML; app.js reads the URL.
  // `/` redirects there, so opening the bare domain shows the app rather than a JSON 404.
  const sendApp: express.RequestHandler = (_req, res) =>
    res.sendFile(path.join(publicDir, "app.html"));
  app.get("/", (_req, res) => res.redirect("/app"));
  app.get("/app", sendApp);
  app.get("/app/*rest", sendApp);
  // Public share page for an event, with Open Graph tags for link previews (step 8).
  app.get("/e/:slug", sharePage);

  // API docs: the OpenAPI spec is generated from the Zod schemas, so it can't drift (step 9).
  const openApiSpec = buildOpenApiSpec(env.APP_BASE_URL);
  app.get("/openapi.json", (_req, res) => res.json(openApiSpec));
  app.use(
    "/docs",
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, { customSiteTitle: "Eventful API docs" }),
  );
  app.use(express.static(publicDir, { index: false }));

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
  app.use("/api/v1/payments", createPaymentsRouter(paymentGateway));
  app.use("/api/v1/tickets", ticketsRouter);
  app.use("/api/v1/notifications", notificationsRouter);
  app.use("/api/v1/analytics", analyticsRouter);

  app.use(notFound);
  app.use(errorHandler); // must be registered last
  return app;
}
