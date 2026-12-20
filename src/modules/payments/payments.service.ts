import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { env } from "../../config/env";
import type { PaymentGateway, VerifiedTransaction } from "../../lib/paystack";
import type { Paginated } from "../../types/api";
import { AppError } from "../../utils/AppError";
import { EventModel } from "../events/event.model";
import {
  DuplicateTicketError,
  getTicketDto,
  issueTicket,
  SoldOutError,
  type TicketDto,
} from "../tickets/tickets.service";
import { TicketModel } from "../tickets/ticket.model";
import { UserModel } from "../users/user.model";
import {
  PaymentModel,
  type PaymentDocument,
  type PaymentStatus,
} from "./payment.model";

/**
 * What checkout returns, as a discriminated union on `kind`. A free event gives you a ticket
 * straight away; a paid one gives you a Paystack page to pay on. The controller and the client
 * switch on `kind`, and TS knows which fields exist in each branch.
 */
export type CheckoutResult =
  | { kind: "ticket"; ticket: TicketDto }
  | {
      kind: "payment";
      reference: string;
      authorizationUrl: string;
      amountKobo: number;
    };

/** A checkout started less than this long ago is reused rather than duplicated. */
const PENDING_REUSE_MS = 30 * 60_000;

export async function checkout(
  gateway: PaymentGateway,
  userId: string,
  eventId: string,
): Promise<CheckoutResult> {
  const [event, user] = await Promise.all([
    EventModel.findById(eventId),
    UserModel.findById(userId),
  ]);
  if (!event) throw AppError.notFound("Event not found");
  if (!user) throw AppError.unauthorized("Account no longer exists");
  if (event.startsAt <= new Date())
    throw AppError.conflict("This event has already started");
  if (await TicketModel.exists({ event: event._id, user: user._id })) {
    throw AppError.conflict("You already have a ticket for this event");
  }
  if (event.ticketsSold >= event.capacity)
    throw AppError.conflict("This event is sold out");

  // Free event: no payment, issue the ticket now.
  if (event.priceKobo === 0) {
    try {
      const ticket = await issueTicket({
        eventId: event._id,
        userId: user._id,
        paymentId: null,
        pricePaidKobo: 0,
      });
      return { kind: "ticket", ticket };
    } catch (err) {
      if (err instanceof SoldOutError)
        throw AppError.conflict("This event is sold out");
      if (err instanceof DuplicateTicketError)
        throw AppError.conflict("You already have a ticket for this event");
      throw err;
    }
  }

  // Idempotent checkout: a double-click, or coming back to the page, reuses the open checkout
  // instead of creating a second payment the user could end up paying twice.
  const open = await PaymentModel.findOne({
    user: user._id,
    event: event._id,
    status: "pending",
    amountKobo: event.priceKobo, // a price change since then means a new checkout
    createdAt: { $gt: new Date(Date.now() - PENDING_REUSE_MS) },
  });
  if (open?.authorizationUrl) {
    return {
      kind: "payment",
      reference: open.reference,
      authorizationUrl: open.authorizationUrl,
      amountKobo: open.amountKobo,
    };
  }

  // Record the payment BEFORE calling Paystack, so a webhook arriving quickly always finds it.
  const payment = await PaymentModel.create({
    reference: `evt_${randomUUID().replaceAll("-", "")}`,
    user: user._id,
    event: event._id,
    creator: event.creator,
    amountKobo: event.priceKobo,
  });

  try {
    const { authorizationUrl } = await gateway.initialize({
      email: user.email,
      amountKobo: payment.amountKobo,
      reference: payment.reference,
      // Paystack sends the payer back here with ?reference=... appended. The web app's payment
      // page calls GET /api/v1/payments/verify and shows the ticket.
      callbackUrl: `${env.APP_BASE_URL}/app/payment`,
      // Tags the transaction as ours: the test account is shared with other apps.
      metadata: {
        app: "eventful",
        eventId: event._id.toString(),
        userId: user._id.toString(),
      },
    });
    payment.authorizationUrl = authorizationUrl;
    await payment.save();
    return {
      kind: "payment",
      reference: payment.reference,
      authorizationUrl,
      amountKobo: payment.amountKobo,
    };
  } catch (err) {
    payment.status = "failed";
    payment.failureReason = "initialize_failed";
    await payment.save();
    throw err;
  }
}

/**
 * Every possible result of trying to turn a payment into a ticket. Each case is a distinct
 * situation the caller must handle; see paymentOutcomeToHttp() for the exhaustive switch.
 */
export type FulfillmentOutcome =
  | { kind: "issued"; ticket: TicketDto }
  | { kind: "already_issued"; ticket: TicketDto }
  | { kind: "not_successful"; status: string }
  | { kind: "in_progress" }
  | {
      kind: "rejected";
      reason: "amount_mismatch" | "sold_out" | "duplicate_ticket";
    }
  | { kind: "unknown_reference" };

const FINAL_FAILURES = new Set(["failed", "abandoned", "reversed"]);

/**
 * Turns a confirmed Paystack transaction into a ticket. It's called from TWO places, the webhook
 * and the verify/callback endpoint, often for the same payment and sometimes at the same moment.
 * So it MUST be idempotent: running it twice gives one ticket, never two.
 */
export async function fulfill(
  tx: VerifiedTransaction,
): Promise<FulfillmentOutcome> {
  const payment = await PaymentModel.findOne({ reference: tx.reference });
  // Not ours (the Paystack test account is shared with other apps): acknowledge and ignore.
  if (!payment) return { kind: "unknown_reference" };

  if (payment.status === "success") {
    if (payment.ticket)
      return {
        kind: "already_issued",
        ticket: await getTicketDto(payment.ticket),
      };
    if (payment.needsRefund)
      return { kind: "rejected", reason: rejectReason(payment.failureReason) };
    return { kind: "in_progress" }; // another call claimed it and is creating the ticket now
  }

  if (tx.status !== "success") {
    if (payment.status === "pending" && FINAL_FAILURES.has(tx.status)) {
      await PaymentModel.updateOne(
        { _id: payment._id, status: "pending" },
        {
          status: tx.status === "abandoned" ? "abandoned" : "failed",
          gatewayResponse: tx.gatewayResponse,
        },
      );
    }
    return { kind: "not_successful", status: tx.status };
  }

  // Never trust the amount from the outside world: it must match what WE asked for.
  if (
    tx.amountKobo !== payment.amountKobo ||
    tx.currency !== payment.currency
  ) {
    await PaymentModel.updateOne(
      { _id: payment._id, status: "pending" },
      {
        status: "failed",
        failureReason: "amount_mismatch",
        gatewayResponse: tx.gatewayResponse,
      },
    );
    return { kind: "rejected", reason: "amount_mismatch" };
  }

  // Atomic claim (the same pattern as refresh tokens): only ONE caller can move the payment to
  // success. If the webhook and the verify endpoint race, the loser gets null.
  // The filter is "not yet success" rather than "pending": a payment marked abandoned can still
  // be completed later on the same Paystack page, and the amount check above has already
  // confirmed the money really arrived.
  const claimed = await PaymentModel.findOneAndUpdate(
    { _id: payment._id, status: { $ne: "success" } },
    {
      status: "success",
      paidAt: tx.paidAt ? new Date(tx.paidAt) : new Date(),
      channel: tx.channel,
      gatewayResponse: tx.gatewayResponse,
    },
    { returnDocument: "after" },
  );
  // Lost the race: the status is now "success", so this second call returns at the top
  // (already_issued or in_progress). It can't loop: the claim only fails once success is set.
  if (!claimed) return fulfill(tx);

  try {
    const ticket = await issueTicket({
      eventId: claimed.event,
      userId: claimed.user,
      paymentId: claimed._id,
      pricePaidKobo: claimed.amountKobo,
    });
    await PaymentModel.updateOne({ _id: claimed._id }, { ticket: ticket.id });
    return { kind: "issued", ticket };
  } catch (err) {
    // The money arrived but there's no seat (sold out since checkout) or they already hold a
    // ticket. Keep status "success" (that's the truth) and flag it for a refund.
    const reason =
      err instanceof SoldOutError
        ? "sold_out"
        : err instanceof DuplicateTicketError
          ? "duplicate_ticket"
          : null;
    if (!reason) throw err;
    await PaymentModel.updateOne(
      { _id: claimed._id },
      { needsRefund: true, failureReason: reason },
    );
    return { kind: "rejected", reason };
  }
}

function rejectReason(
  failureReason: string | null | undefined,
): "amount_mismatch" | "sold_out" | "duplicate_ticket" {
  return failureReason === "sold_out" || failureReason === "duplicate_ticket"
    ? failureReason
    : "amount_mismatch";
}

/** The callback path: ask Paystack directly, then fulfil. A backup for a webhook that's slow or lost. */
export async function verifyAndFulfill(
  gateway: PaymentGateway,
  reference: string,
): Promise<FulfillmentOutcome> {
  // Only call Paystack for references we issued: an unknown one can't be ours.
  if (!(await PaymentModel.exists({ reference })))
    return { kind: "unknown_reference" };
  return fulfill(await gateway.verify(reference));
}

export type PaymentDto = {
  id: string;
  reference: string;
  event: { id: string; title: string };
  payer: { name: string; email: string };
  amountKobo: number;
  currency: string;
  status: PaymentStatus;
  channel: string | null;
  paidAt: string | null;
  needsRefund: boolean;
  failureReason: string | null;
  createdAt: string;
};

export type CreatorPayments = Paginated<PaymentDto> & {
  summary: {
    successfulPayments: number;
    totalCollectedKobo: number;
    needsRefund: number;
  };
};

/** "Creators should be able to see details of payments of all their events." */
export async function listCreatorPayments(
  creatorId: string,
  query: {
    page: number;
    limit: number;
    eventId?: string | undefined;
    status?: PaymentStatus | undefined;
  },
): Promise<CreatorPayments> {
  // Real ObjectIds, not strings: find() casts strings for us, but aggregate() does NOT apply the
  // schema, so a string id in $match would silently match nothing.
  const filter = {
    creator: new Types.ObjectId(creatorId),
    ...(query.eventId && { event: new Types.ObjectId(query.eventId) }),
    ...(query.status && { status: query.status }),
  };
  const [payments, total, totals] = await Promise.all([
    PaymentModel.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    PaymentModel.countDocuments(filter),
    // An aggregation computes the money totals inside MongoDB, instead of loading every payment.
    PaymentModel.aggregate<{
      successfulPayments: number;
      totalCollectedKobo: number;
      needsRefund: number;
    }>([
      { $match: filter },
      {
        $group: {
          _id: null,
          successfulPayments: {
            $sum: { $cond: [{ $eq: ["$status", "success"] }, 1, 0] },
          },
          totalCollectedKobo: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$status", "success"] },
                    { $eq: ["$needsRefund", false] },
                  ],
                },
                "$amountKobo",
                0,
              ],
            },
          },
          needsRefund: { $sum: { $cond: ["$needsRefund", 1, 0] } },
        },
      },
      { $project: { _id: 0 } }, // $group always adds `_id`; drop it so the API returns only the totals
    ]),
  ]);

  const [events, users] = await Promise.all([
    EventModel.find({ _id: { $in: payments.map((p) => p.event) } }).select(
      "title",
    ),
    UserModel.find({ _id: { $in: payments.map((p) => p.user) } }).select(
      "name email",
    ),
  ]);
  const eventTitle = new Map(events.map((e) => [e._id.toString(), e.title]));
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  return {
    items: payments.map((p) =>
      toPaymentDto(
        p,
        eventTitle.get(p.event.toString()),
        userById.get(p.user.toString()),
      ),
    ),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
    summary: totals[0] ?? {
      successfulPayments: 0,
      totalCollectedKobo: 0,
      needsRefund: 0,
    },
  };
}

function toPaymentDto(
  p: PaymentDocument,
  eventTitle: string | undefined,
  user: { name: string; email: string } | undefined,
): PaymentDto {
  return {
    id: p._id.toString(),
    reference: p.reference,
    event: { id: p.event.toString(), title: eventTitle ?? "(deleted event)" },
    payer: { name: user?.name ?? "(deleted user)", email: user?.email ?? "" },
    amountKobo: p.amountKobo,
    currency: p.currency,
    status: p.status,
    channel: p.channel ?? null,
    paidAt: p.paidAt?.toISOString() ?? null,
    needsRefund: p.needsRefund,
    failureReason: p.failureReason ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}
