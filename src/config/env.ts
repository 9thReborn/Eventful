import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ quiet: true });

/**
 * One schema does two jobs:
 *  1. At runtime it checks process.env when the app starts (fail fast, clear message).
 *  2. At compile time, `z.infer` turns it into the `Env` type, so `env.PORT` is a `number`,
 *     not `string | undefined` like raw process.env values.
 * New variables (JWT secrets, Paystack keys, Redis URL) get added here as each step needs them.
 */
/** An optional string where an empty value (`KEY=` in .env) counts as "not set". */
const optionalString = () =>
  z
    .string()
    .optional()
    .transform((v) => v || undefined);
const EnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  // Env vars are always strings; z.coerce turns "4000" into 4000 before validating.
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z
    .string()
    .regex(
      /^mongodb(\+srv)?:\/\//,
      "must be a MongoDB connection string (mongodb:// or mongodb+srv://)",
    ),
  CORS_ORIGIN: z.string().default("*"),

  // ---- Step 2: auth ----
  // HS256 is only as strong as its secret; 32+ chars rules out "secret" or "changeme".
  JWT_ACCESS_SECRET: z.string().min(32, "must be at least 32 characters"),
  // A number of seconds, not "15m": jsonwebtoken's `expiresIn` type only accepts a number or a
  // specific string-pattern type, so a plain `string` from process.env would not type-check.
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900), // 15 minutes
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  // ---- Step 3: cache + rate limiting ----
  // Optional: without it the app uses an in-memory cache (fine for tests and a single
  // instance, but not shared between instances). Empty string counts as "not set", so a blank
  // `REDIS_URL=` line in .env doesn't fail validation. rediss:// (TLS) works for Upstash.
  REDIS_URL: z
    .union([z.literal(""), z.url()])
    .optional()
    .transform((v) => v || undefined),
  // How many reverse proxies sit in front of the app. Render has one, so set 1 there.
  // Without it every request appears to come from the proxy's IP, and one rate-limit bucket
  // would be shared by ALL users.
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_API_PER_MINUTE: z.coerce.number().int().positive().default(100),
  RATE_LIMIT_AUTH_PER_15_MIN: z.coerce.number().int().positive().default(10),

  // ---- Step 4: payments + tickets ----
  PAYSTACK_SECRET_KEY: z
    .string()
    .regex(
      /^sk_(test|live)_/,
      "must be a Paystack secret key (sk_test_... or sk_live_...)",
    ),
  // Optional: when set, webhooks are verified with the newer `Paystack-Signature` header
  // (timestamped, so old webhooks can't be replayed). Without it we fall back to the
  // deprecated `X-Paystack-Signature`, which is keyed with the secret key.
  PAYSTACK_WEBHOOK_SECRET: z
    .union([
      z.literal(""),
      z.string().regex(/^whsec_/, "must start with whsec_"),
    ])
    .optional()
    .transform((v) => v || undefined),
  // Overridable so tests can point the client at a fake server; normally left as the default.
  PAYSTACK_BASE_URL: z.url().default("https://api.paystack.co"),
  // Signs the data inside each ticket's QR code (see lib/qr.ts). Separate from the JWT secret:
  // one secret per purpose, so leaking or rotating one never affects the other.
  QR_SIGNING_SECRET: z.string().min(32, "must be at least 32 characters"),
  // Public address of this API: Paystack sends payers back here after checkout.
  APP_BASE_URL: z.url().default("http://localhost:4000"),
  // ---- Step 6: notifications ----
  // Email provider, chosen in lib/mailer.ts: Brevo's HTTPS API if BREVO_API_KEY is set (works on
  // Render, which blocks outbound SMTP on the free tier), else SMTP if SMTP_HOST/USER/PASS are
  // set (e.g. Ethereal for development), else emails are only printed to the console.
  BREVO_API_KEY: optionalString(),
  SMTP_HOST: optionalString(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: optionalString(),
  SMTP_PASS: optionalString(),
  MAIL_FROM_EMAIL: z.email().default("no-reply@eventful.test"),
  MAIL_FROM_NAME: z.string().default("Eventful"),
  // How often the reminder worker looks for due reminders.
  REMINDER_POLL_SECONDS: z.coerce.number().int().min(5).default(60),
});

export type Env = z.infer<typeof EnvSchema>;

/**
 * Takes the source as a parameter (default: process.env) so tests can pass a fake object
 * instead of editing the real environment.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse({
    ...source,
    // On Render, every web service is told its public URL (https://<name>.onrender.com) in
    // RENDER_EXTERNAL_URL. Use it when APP_BASE_URL isn't set, so links just work after deploy.
    APP_BASE_URL: source.APP_BASE_URL || source.RENDER_EXTERNAL_URL,
  });
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export const env: Env = loadEnv();
