// Runs before every test file (jest.config.js -> setupFiles), so src/config/env.ts
// validates against known test values instead of whatever is in your local .env.
process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/eventful-test";
process.env.JWT_ACCESS_SECRET = "test-secret-that-is-definitely-32-chars-long";
// Tests always use the in-memory cache, even if your .env has a REDIS_URL. dotenv only fills
// variables that are NOT already set, and an empty string counts as "set" (and as "no Redis").
process.env.REDIS_URL = "";
// High enough that the many auth calls in the tests never hit the limit. The limiter itself
// is tested separately with a small limit (tests/unit/rateLimit.test.ts).
process.env.RATE_LIMIT_AUTH_PER_15_MIN = "10000";
process.env.RATE_LIMIT_API_PER_MINUTE = "10000";
// Step 4: dummy Paystack credentials. Tests never call Paystack: they inject a fake gateway.
process.env.PAYSTACK_SECRET_KEY = "sk_test_dummy_key_for_tests";
process.env.PAYSTACK_WEBHOOK_SECRET = "whsec_test_webhook_signing_secret";
process.env.QR_SIGNING_SECRET = "qr-test-secret-that-is-32-chars-long!";
// Step 5: pinned so QR/check-in URLs are the same on every machine. Without this, dotenv fills
// it from your .env, and tests break every time your ngrok URL changes.
process.env.APP_BASE_URL = "http://localhost:4000";
// Step 6: tests never send real email; they inject fakes. Blank these so your .env can't leak in.
process.env.BREVO_API_KEY = "";
process.env.SMTP_HOST = "";