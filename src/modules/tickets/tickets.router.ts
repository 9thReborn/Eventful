import { Router } from "express";
import { authenticate, requireRole } from "../../middleware/auth";
import * as controller from "./tickets.controller";

export const ticketsRouter = Router();

ticketsRouter.get(
  "/mine",
  authenticate,
  requireRole("eventee"),
  controller.mine,
);
ticketsRouter.get(
  "/:id/qr",
  authenticate,
  requireRole("eventee"),
  controller.qr,
);
