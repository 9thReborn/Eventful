import request from "supertest";
import { createApp } from "../../src/app";

// Goes through the full middleware stack (helmet, cors, json parser, routes, 404, error handler)
// without opening a port or connecting to MongoDB.
const app = createApp();

describe("app wiring", () => {
  it("GET /health -> 200 with status and DB state", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: "ok",
      database: "disconnected",
    });
  });

  it("unknown route -> 404 in the standard error shape", async () => {
    const res = await request(app).get("/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("malformed JSON -> 400, not a 500", async () => {
    const res = await request(app)
      .post("/health")
      .set("Content-Type", "application/json")
      .send('{"broken": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("MALFORMED_JSON");
  });

  it("sets security headers and hides X-Powered-By", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
});
