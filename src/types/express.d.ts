import type { Role } from "../modules/users/user.model";

/**
 * Declaration merging: if you declare an interface with the same name as an existing one,
 * TypeScript merges the two. Express's own types declare `Express.Request` in the global
 * scope; adding `user` here makes `req.user` exist everywhere, with no casts.
 *
 * `user?` is optional on purpose: on public routes no one has authenticated, so claiming it
 * always exists would be a lie. Protected handlers get a guaranteed user via getAuthUser().
 */
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export interface AuthUser {
  id: string;
  role: Role;
}

// `declare global` only works inside a module. The import above makes this file a module;
// this empty export keeps it one even if the import is ever removed.
export {};
