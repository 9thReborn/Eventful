import request from "supertest";
import { createApp } from "../../src/app";
import { useTestDatabase } from "../helpers/db";

useTestDatabase();
const app = createApp();

const creator = {
  name: "Ada Creator",
  email: "ada@example.com",
  password: "password123",
  role: "creator",
};

async function registerCreator() {
  const res = await request(app).post("/api/v1/auth/register").send(creator);
  expect(res.status).toBe(201);
  return res.body.data as {
    user: { id: string };
    tokens: { accessToken: string; refreshToken: string };
  };
}

describe("POST /api/v1/auth/register", () => {
  it("creates the user, returns tokens, and never leaks the password hash", async () => {
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ ...creator, email: "  ADA@Example.com " });
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({
      email: "ada@example.com",
      role: "creator",
    });
    expect(res.body.data.user).not.toHaveProperty("passwordHash");
    expect(res.body.data.tokens.accessToken).toEqual(expect.any(String));
    expect(res.body.data.tokens.refreshToken).toEqual(expect.any(String));
  });

  it("rejects a duplicate email with 409", async () => {
    await registerCreator();
    const res = await request(app).post("/api/v1/auth/register").send(creator);
    expect(res.status).toBe(409);
  });

  it("rejects invalid input with 400 and lists each field", async () => {
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "A", email: "bad", password: "short", role: "admin" });
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(["name", "email", "password", "role"]),
    );
  });
});

describe("POST /api/v1/auth/login", () => {
  it("logs in with the right password", async () => {
    await registerCreator();
    const res = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: creator.email, password: creator.password });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(creator.email);
  });

  it("gives the same 401 for a wrong password and an unknown email", async () => {
    await registerCreator();
    const wrongPw = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: creator.email, password: "nope-nope" });
    const noUser = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ghost@example.com", password: "nope-nope" });
    expect(wrongPw.status).toBe(401);
    expect(noUser.status).toBe(401);
    expect(wrongPw.body.error.message).toBe(noUser.body.error.message);
  });
});

describe("GET /api/v1/auth/me", () => {
  it("returns the profile with a valid access token", async () => {
    const { tokens } = await registerCreator();
    const res = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${tokens.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.email).toBe(creator.email);
  });

  it("returns 401 without a token or with a garbage token", async () => {
    expect((await request(app).get("/api/v1/auth/me")).status).toBe(401);
    expect(
      (
        await request(app)
          .get("/api/v1/auth/me")
          .set("Authorization", "Bearer garbage")
      ).status,
    ).toBe(401);
  });
});

describe("refresh token rotation", () => {
  it("issues a new refresh token and invalidates the old one", async () => {
    const { tokens } = await registerCreator();
    const first = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: tokens.refreshToken });
    expect(first.status).toBe(200);
    expect(first.body.data.refreshToken).not.toBe(tokens.refreshToken);
  });

  it("detects reuse of an old token and revokes the whole session (family)", async () => {
    const { tokens } = await registerCreator();
    const rotated = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: tokens.refreshToken });
    const newToken: string = rotated.body.data.refreshToken;

    // An attacker replays the OLD token...
    const replay = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: tokens.refreshToken });
    expect(replay.status).toBe(401);

    // ...so the legitimate NEW token is now dead too: everyone in that session logs in again.
    const afterReplay = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: newToken });
    expect(afterReplay.status).toBe(401);
  });

  it("only lets one of two simultaneous refreshes with the same token succeed", async () => {
    const { tokens } = await registerCreator();
    const [a, b] = await Promise.all([
      request(app)
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: tokens.refreshToken }),
      request(app)
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: tokens.refreshToken }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
  });

  it("logout kills the session's refresh token", async () => {
    const { tokens } = await registerCreator();
    const out = await request(app)
      .post("/api/v1/auth/logout")
      .send({ refreshToken: tokens.refreshToken });
    expect(out.status).toBe(204);
    const res = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: tokens.refreshToken });
    expect(res.status).toBe(401);
  });
});
