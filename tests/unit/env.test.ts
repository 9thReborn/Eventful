import { loadEnv } from "../../src/config/env";

describe("loadEnv", () => {
  it("applies defaults and coerces PORT to a number", () => {
    const env = loadEnv({
      MONGODB_URI: "mongodb://localhost/eventful",
      PORT: "5000",
    });
    expect(env.PORT).toBe(5000);
    expect(env.NODE_ENV).toBe("development");
    expect(env.CORS_ORIGIN).toBe("*");
  });

  it("accepts mongodb+srv URIs (Atlas)", () => {
    expect(() =>
      loadEnv({ MONGODB_URI: "mongodb+srv://user:pw@cluster.example.net/db" }),
    ).not.toThrow();
  });

  it("fails fast with a readable message when a variable is missing or invalid", () => {
    expect(() => loadEnv({})).toThrow(/MONGODB_URI/);
    expect(() => loadEnv({ MONGODB_URI: "postgres://nope" })).toThrow(
      /MongoDB connection string/,
    );
    expect(() =>
      loadEnv({ MONGODB_URI: "mongodb://x", NODE_ENV: "staging" }),
    ).toThrow(/NODE_ENV/);
  });
});
