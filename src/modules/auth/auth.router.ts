import { Router } from "express";
import { authenticate } from "../../middleware/auth";
import * as authController from "./auth.controller";

// Rate limiting for /login and /register arrives in step 3, together with Redis as its store.
export const authRouter = Router();

authRouter.post("/register", authController.register);
authRouter.post("/login", authController.login);
authRouter.post("/refresh", authController.refresh);
authRouter.post("/logout", authController.logout);
authRouter.get("/me", authenticate, authController.me);
