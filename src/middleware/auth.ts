import type { Request, RequestHandler } from "express";
import { verifyAccessToken } from "../modules/auth/tokens";
import type { Role } from "../modules/users/user.model";
import type { AuthUser } from "../types/express";
import { AppError } from "../utils/AppError";

/** Requires `Authorization: Bearer <access token>` and sets req.user. */
export const authenticate: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw AppError.unauthorized();

  const claims = verifyAccessToken(header.slice("Bearer ".length));
  req.user = { id: claims.sub, role: claims.role };
  next();
};

/**
 * A *rest parameter* typed `Role[]`, so you can write requireRole('creator') or
 * requireRole('creator', 'eventee'), and requireRole('admin') is a compile error.
 * Must run after authenticate().
 */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    const user = getAuthUser(req);
    if (!roles.includes(user.role)) throw AppError.forbidden();
    next();
  };
}

/**
 * Turns `AuthUser | undefined` into `AuthUser` for protected handlers. If the route forgot to
 * use authenticate(), this throws a 401 instead of crashing on `undefined.id`. The fallback is
 * safe, and the return type means callers never need `req.user!`.
 */
export function getAuthUser(req: Request): AuthUser {
  if (!req.user) throw AppError.unauthorized();
  return req.user;
}
