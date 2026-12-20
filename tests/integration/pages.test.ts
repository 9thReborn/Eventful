import request from "supertest";
import { createApp } from "../../src/app";

// Pages and docs: none of these touch the database.
const app = createApp();

describe("web app and docs", () => {
  it("redirects / to the web app, and serves it for any /app path (incl. Paystack's return)", async () => {
    const root = await request(app).get("/");
    expect(root.status).toBe(302);
    expect(root.headers.location).toBe("/app");

    for (const path of ["/app", "/app/payment?reference=evt_1"]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(200);
      expect(res.text).toContain('<script src="/app.js"></script>');
    }
    expect((await request(app).get("/app.js")).status).toBe(200);
    expect((await request(app).get("/app.css")).status).toBe(200);
  });

  it("allows https cover images in the Content-Security-Policy, but still only same-origin scripts", async () => {
    const csp = (await request(app).get("/app")).headers[
      "content-security-policy"
    ] as string;
    expect(csp).toMatch(/img-src 'self' data: https:/);
    expect(csp).toMatch(/script-src 'self'/);
  });

  it("serves an OpenAPI 3 spec generated from the Zod schemas, and Swagger UI", async () => {
    const spec = (await request(app).get("/openapi.json")).body;
    expect(spec.openapi).toBe("3.0.3");
    const operations = Object.values(
      spec.paths as Record<string, object>,
    ).flatMap((p) => Object.keys(p));
    expect(operations.length).toBeGreaterThanOrEqual(30);

    // The register body comes straight from RegisterSchema: same constraints as the validation.
    const register =
      spec.paths["/api/v1/auth/register"].post.requestBody.content[
        "application/json"
      ].schema;
    expect(register.properties.password.minLength).toBe(8);
    expect(register.properties.role.enum).toEqual(["creator", "eventee"]);
    // Protected routes declare the bearer token; public ones don't.
    expect(spec.paths["/api/v1/events"].post.security).toEqual([
      { bearerAuth: [] },
    ]);
    expect(spec.paths["/api/v1/events"].get.security).toBeUndefined();

    const docs = await request(app).get("/docs/");
    expect(docs.status).toBe(200);
    expect(docs.text).toContain("swagger-ui");
  });
});
