import { createHash, randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../../config/env";
import { ROLES } from "../users/user.model";
import { AppError } from "../../utils/AppError";

/** What a valid access token proves: who you are and what role you have. */
export const AccessTokenClaimsSchema = z.object({
  sub: z.string().min(1),
  role: z.enum(ROLES),
});
export type AccessTokenClaims = z.infer<typeof AccessTokenClaimsSchema>;

export function signAccessToken(claims: AccessTokenClaims): string {
  return jwt.sign(claims, env.JWT_ACCESS_SECRET, {
    algorithm: "HS256",
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
  });
}

/**
 * jwt.verify() returns `string | JwtPayload`, and JwtPayload lets any property be `any`.
 * Writing `as AccessTokenClaims` would only silence the compiler: if a token were signed with
 * different claims (an old version of the app, say), we'd carry on with bad data.
 * Parsing with Zod checks the shape at runtime, and only then does TS trust the type.
 * Rule of thumb: data from outside the process (requests, tokens, webhooks) gets parsed, not cast.
 */
export function verifyAccessToken(token: string): AccessTokenClaims {
  let decoded: unknown;
  try {
    // Pinning algorithms stops a token that claims a different algorithm (e.g. "none") being accepted.
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"] });
  } catch {
    throw AppError.unauthorized("Invalid or expired access token");
  }
  const parsed = AccessTokenClaimsSchema.safeParse(decoded);
  if (!parsed.success) throw AppError.unauthorized("Invalid access token");
  return parsed.data;
}

/**
 * Refresh tokens are random strings, not JWTs. Every refresh looks the token up in the DB
 * anyway (that's what makes revocation and rotation possible), so a self-contained signed
 * token would add nothing.
 */
export function generateRefreshToken(): string {
  return randomBytes(48).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newTokenFamily(): string {
  return randomUUID();
}