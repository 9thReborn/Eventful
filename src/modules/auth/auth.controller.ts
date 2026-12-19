import type { RequestHandler } from "express";
import { getAuthUser } from "../../middleware/auth";
import { validated } from "../../middleware/validate";
import type { ApiSuccess } from "../../types/api";
import type { PublicUser } from "../users/user.model";
import { LoginSchema, RefreshSchema, RegisterSchema } from "./auth.schemas";
import * as authService from "./auth.service";

// Controllers translate HTTP to service calls and back: no business logic here.
// `ApiSuccess<AuthResult>` on each response makes TS check the shape against what the API promises.

export const register = validated(
  { body: RegisterSchema },
  async (req, res) => {
    const result = await authService.register(req.valid.body);
    const body: ApiSuccess<authService.AuthResult> = { data: result };
    res.status(201).json(body);
  },
);

export const login = validated({ body: LoginSchema }, async (req, res) => {
  const body: ApiSuccess<authService.AuthResult> = {
    data: await authService.login(req.valid.body),
  };
  res.json(body);
});

export const refresh = validated({ body: RefreshSchema }, async (req, res) => {
  const tokens = await authService.refresh(req.valid.body.refreshToken);
  const body: ApiSuccess<authService.AuthTokens> = { data: tokens };
  res.json(body);
});

export const logout = validated({ body: RefreshSchema }, async (req, res) => {
  await authService.logout(req.valid.body.refreshToken);
  res.status(204).end();
});

export const me: RequestHandler = async (req, res) => {
  const body: ApiSuccess<PublicUser> = {
    data: await authService.getProfile(getAuthUser(req).id),
  };
  res.json(body);
};