import {
  Schema,
  model,
  type HydratedDocument,
  type InferSchemaType,
} from "mongoose";

export const NOTIFICATION_TYPES = ["event_reminder"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * An in-app inbox entry. WebSocket pushes only reach users who are online right now. Storing
 * each notification means someone who was offline still sees it next time they open the app.
 */
const notificationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true },
    body: { type: String, required: true },
    eventId: { type: Schema.Types.ObjectId, ref: "Event", default: null },
    readAt: { type: Date, default: null },
  },
  { timestamps: true },
);

notificationSchema.index({ user: 1, createdAt: -1 }); // "my latest notifications"

export type NotificationDocument = HydratedDocument<
  InferSchemaType<typeof notificationSchema>
>;
export const NotificationModel = model("Notification", notificationSchema);

export type NotificationDto = {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  eventId: string | null;
  read: boolean;
  createdAt: string;
};

export function toNotificationDto(n: NotificationDocument): NotificationDto {
  return {
    id: n._id.toString(),
    type: n.type,
    title: n.title,
    body: n.body,
    eventId: n.eventId?.toString() ?? null,
    read: n.readAt != null,
    createdAt: n.createdAt.toISOString(),
  };
}
