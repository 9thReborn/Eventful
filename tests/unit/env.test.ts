import { loadEnv } from "../../src/config/env";

// The minimum a valid environment needs. Each test spreads it and overrides one thing, so a
// new required variable means updating this one object, not every test.
const required = {
  MONGODB_URI: "mongodb://localhost/eventful",
  JWT_ACCESS_SECRET: "x".repeat(32),
  PAYSTACK_SECRET_KEY: "sk_test_abc",
  QR_SIGNING_SECRET: "q".repeat(32),
};

describe("loadEnv", () => {
  it("applies defaults and coerces numeric strings to numbers", () => {
    const env = loadEnv({ ...required, PORT: "5000" });
    expect(env.PORT).toBe(5000);
    expect(env.NODE_ENV).toBe("development");
    expect(env.CORS_ORIGIN).toBe("*");
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.REFRESH_TOKEN_TTL_DAYS).toBe(7);
  });

  it("accepts mongodb+srv URIs (Atlas)", () => {
    expect(() =>
      loadEnv({
        ...required,
        MONGODB_URI: "mongodb+srv://user:pw@cluster.example.net/db",
      }),
    ).not.toThrow();
  });

  it("fails fast with a readable message when a variable is missing or invalid", () => {
    expect(() => loadEnv({})).toThrow(/MONGODB_URI/);
    expect(() =>
      loadEnv({ ...required, MONGODB_URI: "postgres://nope" }),
    ).toThrow(/MongoDB connection string/);
    expect(() => loadEnv({ ...required, NODE_ENV: "staging" })).toThrow(
      /NODE_ENV/,
    );
  });

  it("rejects a Paystack key that isn't a secret key (e.g. the public pk_ key)", () => {
    expect(() =>
      loadEnv({ ...required, PAYSTACK_SECRET_KEY: "pk_test_abc" }),
    ).toThrow(/Paystack secret key/);
  });

  it("uses Render's RENDER_EXTERNAL_URL as APP_BASE_URL unless APP_BASE_URL is set", () => {
    const onRender = {
      ...required,
      RENDER_EXTERNAL_URL: "https://eventful-api.onrender.com",
    };
    expect(loadEnv(onRender).APP_BASE_URL).toBe(
      "https://eventful-api.onrender.com",
    );
    expect(
      loadEnv({ ...onRender, APP_BASE_URL: "https://events.example.com" })
        .APP_BASE_URL,
    ).toBe("https://events.example.com");
    expect(loadEnv(required).APP_BASE_URL).toBe("http://localhost:4000");
  });

  it("rejects a JWT secret that is too short to be safe", () => {
    expect(() => loadEnv({ ...required, JWT_ACCESS_SECRET: "secret" })).toThrow(
      /32 characters/,
    );
  });
});
