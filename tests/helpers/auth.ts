import type { Express } from "express";
import request from "supertest";
import type { Role } from "../../src/modules/users/user.model";

let counter = 0;

/** Registers a fresh user with the given role and returns their id and access token. */
export async function registerUser(
  app: Express,
  role: Role,
): Promise<{ id: string; token: string }> {
  counter += 1;
  const res = await request(app)
    .post("/api/v1/auth/register")
    .send({
      name: `${role} ${counter}`,
      email: `${role}${counter}@example.com`,
      password: "password123",
      role,
    });
  if (res.status !== 201)
    throw new Error(
      `registerUser failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  return { id: res.body.data.user.id, token: res.body.data.tokens.accessToken };
}
