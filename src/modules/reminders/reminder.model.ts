import {
  Schema,
  model,
  type HydratedDocument,
  type InferSchemaType,
} from "mongoose";

export const REMINDER_SOURCES = ["creator", "eventee"] as const;
export type ReminderSource = (typeof REMINDER_SOURCES)[number];

/**
 * pending -> sending -> sent
 *                   \-> pending (retry, with a later sendAt) -> ... -> failed
 * pending -> cancelled (event already started, muted, or deleted)
 */
export const REMINDER_STATUSES = [
  "pending",
  "sending",
  "sent",
  "cancelled",
  "failed",
] as const;

/**
 * One scheduled reminder for one ticket holder.
 *
 * `offsetMinutes` is the source of truth ("1440 = 1 day before the event"). `sendAt` is derived
 * from it (event.startsAt - offset) and stored only so the worker can find due reminders with a
 * single indexed query. When an event is rescheduled, every pending sendAt is recomputed from
 * its offset, so the reminders move with the event.
 */
const reminderSchema = new Schema(
  {
    event: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    ticket: { type: Schema.Types.ObjectId, ref: "Ticket", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    source: { type: String, enum: REMINDER_SOURCES, required: true },
    offsetMinutes: { type: Number, required: true, min: 1 },
    sendAt: { type: Date, required: true },
    status: { type: String, enum: REMINDER_STATUSES, default: "pending" },
    attempts: { type: Number, default: 0 },
    claimedAt: { type: Date, default: null }, // when the worker took it (to spot crashed workers)
    sentAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true },
);

// The worker's query: "pending reminders whose sendAt has passed, oldest first".
reminderSchema.index({ status: 1, sendAt: 1 });
reminderSchema.index({ ticket: 1 });
reminderSchema.index({ event: 1, status: 1 });

export type ReminderDocument = HydratedDocument<
  InferSchemaType<typeof reminderSchema>
>;
export const ReminderModel = model("Reminder", reminderSchema);

export type ReminderDto = {
  id: string;
  source: ReminderSource;
  offsetMinutes: number;
  sendAt: string;
  status: (typeof REMINDER_STATUSES)[number];
  sentAt: string | null;
};

export function toReminderDto(r: ReminderDocument): ReminderDto {
  return {
    id: r._id.toString(),
    source: r.source,
    offsetMinutes: r.offsetMinutes,
    sendAt: r.sendAt.toISOString(),
    status: r.status,
    sentAt: r.sentAt?.toISOString() ?? null,
  };
}
