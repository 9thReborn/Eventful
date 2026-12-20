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

// Door check-in: the event's creator scans a ticket (ownership checked in the service).
ticketsRouter.post("/check-in", authenticate, requireRole("creator"), controller.checkIn);
