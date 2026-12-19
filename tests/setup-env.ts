// Runs before every test file (jest.config.js -> setupFiles), so src/config/env.ts
// validates against known test values instead of whatever is in your local .env.
process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/eventful-test";
process.env.JWT_ACCESS_SECRET = "test-secret-that-is-definitely-32-chars-long";