import { Router } from "express";
import { env } from "../../config/env";
import { authenticate } from "../../middleware/auth";
import { createRateLimiter } from "../../middleware/rateLimit";
import * as authController from "./auth.controller";

// Rate limiting for /login and /register arrives in step 3, together with Redis as its store.
export const authRouter = Router();

/**
 * Strict limit on the endpoints that take a password or a token: 10 attempts per 15 minutes
 * per IP by default. That makes guessing passwords or tokens impractically slow without
 * bothering real users. One shared limiter, so login, register and refresh share one budget.
 */
const authLimiter = createRateLimiter({
  name: "auth",
  windowMs: 15 * 60_000,
  limit: env.RATE_LIMIT_AUTH_PER_15_MIN,
});

authRouter.post("/register", authLimiter, authController.register);
authRouter.post("/login", authLimiter, authController.login);
authRouter.post("/refresh", authLimiter, authController.refresh);
authRouter.post("/logout", authController.logout);
authRouter.get("/me", authenticate, authController.me);
