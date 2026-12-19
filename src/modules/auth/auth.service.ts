import type { Types } from "mongoose";
import { env } from "../../config/env";
import { hashPassword, verifyPassword } from "../../lib/password";
import { AppError } from "../../utils/AppError";
import {
  UserModel,
  toPublicUser,
  type PublicUser,
  type Role,
} from "../users/user.model";
import { RefreshTokenModel } from "./refreshToken.model";
import type { LoginInput, RegisterInput } from "./auth.schemas";
import {
  generateRefreshToken,
  hashToken,
  newTokenFamily,
  signAccessToken,
} from "./tokens";

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token expires, so a client knows when to refresh. */
  expiresIn: number;
}

export interface AuthResult {
  user: PublicUser;
  tokens: AuthTokens;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// A real scrypt hash of a random password. Used when the email doesn't exist so a login
// takes the same time either way; otherwise timing would reveal which emails are registered.
const DUMMY_HASH_PROMISE = hashPassword("dummy-password-for-timing");

/** Issues an access token plus a new refresh token in `family` (a new family = a new login). */
async function issueTokens(
  userId: Types.ObjectId,
  role: Role,
  family: string = newTokenFamily(),
): Promise<AuthTokens> {
  const refreshToken = generateRefreshToken();
  await RefreshTokenModel.create({
    user: userId,
    tokenHash: hashToken(refreshToken),
    family,
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS),
  });
  return {
    accessToken: signAccessToken({ sub: userId.toString(), role }),
    refreshToken,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
  };
}

export async function register(input: RegisterInput): Promise<AuthResult> {
  // Not a separate "does the email exist?" query: two simultaneous sign-ups could both pass
  // that check. The unique index is the real guarantee; we translate its error (code 11000).
  try {
    const user = await UserModel.create({
      name: input.name,
      email: input.email,
      passwordHash: await hashPassword(input.password),
      role: input.role,
    });
    return {
      user: toPublicUser(user),
      tokens: await issueTokens(user._id, user.role),
    };
  } catch (err) {
    if (isDuplicateKeyError(err))
      throw AppError.conflict("An account with this email already exists");
    throw err;
  }
}

export async function login(input: LoginInput): Promise<AuthResult> {
  const user = await UserModel.findOne({ email: input.email }).select(
    "+passwordHash",
  );
  const valid = await verifyPassword(
    input.password,
    user?.passwordHash ?? (await DUMMY_HASH_PROMISE),
  );
  // Same message for "no such email" and "wrong password", so the API doesn't reveal which emails exist.
  if (!user || !valid) throw AppError.unauthorized("Invalid email or password");
  return {
    user: toPublicUser(user),
    tokens: await issueTokens(user._id, user.role),
  };
}

/**
 * Rotation with reuse detection:
 *  - Valid, unused token: revoke it, then issue a new one in the same family.
 *  - Token already revoked: someone is replaying an old token. Either it was stolen, or the
 *    thief already used it and the real user is now holding the revoked one. We can't tell
 *    which, so we revoke the whole family and both have to log in again.
 */
export async function refresh(refreshToken: string): Promise<AuthTokens> {
  const tokenHash = hashToken(refreshToken);
  const now = new Date();

  // Atomic "claim": find an unrevoked, unexpired token AND revoke it in one operation. If two
  // requests race with the same token, only one gets the document back; the other sees null.
  // A find-then-save would let both succeed.
  const claimed = await RefreshTokenModel.findOneAndUpdate(
    { tokenHash, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { revokedAt: now } },
  );

  if (!claimed) {
    const existing = await RefreshTokenModel.findOne({ tokenHash });
    if (existing?.revokedAt) {
      await RefreshTokenModel.updateMany(
        { family: existing.family, revokedAt: null },
        { $set: { revokedAt: now } },
      );
    }
    throw AppError.unauthorized("Invalid or expired refresh token");
  }

  const user = await UserModel.findById(claimed.user);
  if (!user) throw AppError.unauthorized("Account no longer exists");
  return issueTokens(user._id, user.role, claimed.family);
}

/** Logout ends this session (the whole family), not the user's sessions on other devices. */
export async function logout(refreshToken: string): Promise<void> {
  const token = await RefreshTokenModel.findOne({ tokenHash: hashToken(refreshToken) });
  if (!token) return; // logout is idempotent: an unknown token is already "logged out"
  await RefreshTokenModel.updateMany(
    { family: token.family, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function getProfile(userId: string): Promise<PublicUser> {
  const user = await UserModel.findById(userId);
  if (!user) throw AppError.notFound("User not found");
  return toPublicUser(user);
}

/** Type predicate: narrows `unknown` to "an object with a numeric code of 11000". */
function isDuplicateKeyError(err: unknown): err is { code: 11000 } {
  return typeof err === "object" && err !== null && "code" in err && err.code === 11000;
}