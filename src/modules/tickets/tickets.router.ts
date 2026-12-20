import { Router } from "express";
import { authenticate, requireRole } from "../../middleware/auth";
import * as controller from "./tickets.controller";
import * as reminders from "../reminders/reminders.controller";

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

// An eventee's reminders for one of their tickets (ownership checked in the service).
const eventeeOnly = [authenticate, requireRole("eventee")];
ticketsRouter.get("/:id/reminders", ...eventeeOnly, reminders.list);
ticketsRouter.post("/:id/reminders", ...eventeeOnly, reminders.add);
ticketsRouter.patch("/:id/reminders/settings", ...eventeeOnly, reminders.settings);
ticketsRouter.delete("/:id/reminders/:reminderId", ...eventeeOnly, reminders.remove);
