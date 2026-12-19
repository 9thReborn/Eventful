import {
  Schema,
  model,
  type HydratedDocument,
  type InferSchemaType,
} from "mongoose";

export const PAYMENT_STATUSES = [
  "pending",
  "success",
  "failed",
  "abandoned",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

const paymentSchema = new Schema(
  {
    // Our own reference, sent to Paystack and echoed back in webhooks: how we match them up.
    reference: { type: String, required: true, unique: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    event: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    // Copied from the event, so "all payments for my events" is one indexed query.
    creator: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // The price at checkout. Compared with the amount Paystack reports before issuing a
    // ticket, so a tampered or changed amount is never accepted.
    amountKobo: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: ["NGN"], default: "NGN" },
    status: { type: String, enum: PAYMENT_STATUSES, default: "pending" },
    authorizationUrl: { type: String, default: null },
    paidAt: { type: Date, default: null },
    channel: { type: String, default: null }, // card, bank, ussd, ...
    gatewayResponse: { type: String, default: null },
    ticket: { type: Schema.Types.ObjectId, ref: "Ticket", default: null },
    // The money arrived but no ticket could be issued (the event sold out in the meantime, or
    // the user already had a ticket). Refunds are out of scope, so we flag it for the creator.
    needsRefund: { type: Boolean, default: false },
    failureReason: { type: String, default: null },
  },
  { timestamps: true },
);

paymentSchema.index({ creator: 1, createdAt: -1 }); // creator's payments page, newest first
paymentSchema.index({ user: 1, event: 1, status: 1 }); // "does this user already have a pending checkout?"

export type Payment = InferSchemaType<typeof paymentSchema>;
export type PaymentDocument = HydratedDocument<Payment>;
export const PaymentModel = model("Payment", paymentSchema);
