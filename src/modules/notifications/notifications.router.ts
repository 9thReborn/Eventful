import { Router } from "express";
import { z } from "zod";
import { authenticate, getAuthUser } from "../../middleware/auth";
import { validated } from "../../middleware/validate";
import type { ApiSuccess } from "../../types/api";
import { AppError } from "../../utils/AppError";
import { ObjectIdString } from "../events/events.schemas";
import {
  NotificationModel,
  toNotificationDto,
  type NotificationDto,
} from "./notification.model";

// Small enough that the "service" logic lives here; split it out if it grows.
export const notificationsRouter = Router();
notificationsRouter.use(authenticate); // every route below needs a logged-in user (any role)

/** The latest 50 notifications, newest first: the in-app inbox. */
notificationsRouter.get(
  "/",
  validated({}, async (req, res) => {
    const items = await NotificationModel.find({ user: getAuthUser(req).id })
      .sort({ createdAt: -1 })
      .limit(50);
    const body: ApiSuccess<NotificationDto[]> = {
      data: items.map(toNotificationDto),
    };
    res.json(body);
  }),
);

notificationsRouter.patch(
  "/:id/read",
  validated({ params: z.object({ id: ObjectIdString }) }, async (req, res) => {
    // The user filter means you can only mark YOUR notifications; others look like a 404.
    const updated = await NotificationModel.findOneAndUpdate(
      { _id: req.valid.params.id, user: getAuthUser(req).id },
      { $set: { readAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!updated) throw AppError.notFound("Notification not found");
    const body: ApiSuccess<NotificationDto> = {
      data: toNotificationDto(updated),
    };
    res.json(body);
  }),
);
