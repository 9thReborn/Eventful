import {
  Schema,
  model,
  type HydratedDocument,
  type InferSchemaType,
} from "mongoose";

const ticketSchema = new Schema(
  {
    event: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // Copied from the event. Creator dashboards (attendees, analytics) can then query tickets
    // directly, without first looking up which events belong to the creator.
    creator: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // null for free events: no payment was involved.
    payment: { type: Schema.Types.ObjectId, ref: "Payment", default: null },
    pricePaidKobo: { type: Number, required: true, min: 0 },
    // Set by check-in (step 5). null = not yet used.
    scannedAt: { type: Date, default: null },
    scannedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    // The eventee opted out of the creator's default reminders (their own still apply).
    muteCreatorReminders: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// One ticket per eventee per event (a confirmed requirement). Enforced by the database, so
// even two simultaneous purchases can't both succeed.
ticketSchema.index({ event: 1, user: 1 }, { unique: true });

export type Ticket = InferSchemaType<typeof ticketSchema>;
export type TicketDocument = HydratedDocument<Ticket>;
export const TicketModel = model("Ticket", ticketSchema);
