import type { Types } from "mongoose";
import {
  createTicketCode,
  extractTicketCode,
  parseTicketCode,
  ticketQrPng,
} from "../../lib/qr";
import type { Paginated } from "../../types/api";
import { AppError } from "../../utils/AppError";
import { EventModel } from "../events/event.model";
import { invalidateEvent } from "../events/events.service";
import { syncCreatorReminders } from "../reminders/reminders.service";
import { invalidateCreatorAnalytics } from "../analytics/analytics.service";
import { UserModel } from "../users/user.model";
import { TicketModel, type TicketDocument } from "./ticket.model";

export type TicketDto = {
  id: string;
  eventId: string;
  pricePaidKobo: number;
  checkedIn: boolean;
  scannedAt: string | null;
  purchasedAt: string;
  /** Owner-only view: the signed code inside the QR, and where to fetch the image. */
  code: string;
  qrImageUrl: string;
  event: {
    title: string;
    startsAt: string;
    venue: string;
    slug: string;
  } | null;
};

function toTicketDto(t: TicketDocument, event: TicketDto["event"]): TicketDto {
  const id = t._id.toString();
  return {
    id,
    eventId: t.event.toString(),
    pricePaidKobo: t.pricePaidKobo,
    checkedIn: t.scannedAt !== null,
    scannedAt: t.scannedAt?.toISOString() ?? null,
    purchasedAt: t.createdAt.toISOString(),
    code: createTicketCode(id),
    qrImageUrl: `/api/v1/tickets/${id}/qr`,
    event,
  };
}

/**
 * Reserves one seat, atomically. The filter ("ticketsSold < capacity") and the $inc happen in
 * ONE operation on one document, which MongoDB guarantees is atomic. If 100 buyers race for the
 * last seat, exactly one update matches and the other 99 get null. A read-check-write version
 * ("find, see seats left, then save") would let several of them through: overselling.
 */
async function reserveSeat(eventId: Types.ObjectId | string) {
  return EventModel.findOneAndUpdate(
    { _id: eventId, $expr: { $lt: ["$ticketsSold", "$capacity"] } },
    { $inc: { ticketsSold: 1 } },
    { returnDocument: "after" },
  );
}

export class SoldOutError extends Error {}
export class DuplicateTicketError extends Error {}

/**
 * Issues a ticket: reserve a seat, then create the ticket. Used for free events (at checkout)
 * and paid ones (once the payment is confirmed).
 */
export async function issueTicket(params: {
  eventId: Types.ObjectId;
  userId: Types.ObjectId | string;
  paymentId: Types.ObjectId | null;
  pricePaidKobo: number;
}): Promise<TicketDto> {
  const event = await reserveSeat(params.eventId);
  if (!event) throw new SoldOutError();

  try {
    const ticket = await TicketModel.create({
      event: event._id,
      user: params.userId,
      creator: event.creator,
      payment: params.paymentId,
      pricePaidKobo: params.pricePaidKobo,
    });
    await invalidateEvent(event); // seatsLeft changed: refresh cached listings and the detail page
    await invalidateCreatorAnalytics(event.creator.toString()); // tickets sold / revenue changed
    // Schedule the creator's default reminders for this ticket holder. Best effort, OUTSIDE the
    // seat logic: a reminder hiccup must never undo a ticket that was just paid for.
    await syncCreatorReminders(ticket, event).catch((err: unknown) =>
      console.error("Could not schedule reminders:", (err as Error).message),
    );
    return toTicketDto(ticket, summary(event));
  } catch (err) {
    // The unique (event, user) index fired: they already hold a ticket. Give the seat back.
    await EventModel.updateOne(
      { _id: event._id },
      { $inc: { ticketsSold: -1 } },
    );
    if (isDuplicateKey(err)) throw new DuplicateTicketError();
    throw err;
  }
}

export async function getTicketDto(
  ticketId: Types.ObjectId | string,
): Promise<TicketDto> {
  const ticket = await TicketModel.findById(ticketId);
  if (!ticket) throw AppError.notFound("Ticket not found");
  const event = await EventModel.findById(ticket.event);
  return toTicketDto(ticket, event ? summary(event) : null);
}

/** The eventee's tickets, soonest event first. */
export async function listMyTickets(userId: string): Promise<TicketDto[]> {
  const tickets = await TicketModel.find({ user: userId });
  // One query for all the events, rather than one per ticket (the "N+1 queries" problem).
  const events = await EventModel.find({
    _id: { $in: tickets.map((t) => t.event) },
  });
  const byId = new Map(events.map((e) => [e._id.toString(), e]));
  return tickets
    .map((t) => {
      const e = byId.get(t.event.toString());
      return toTicketDto(t, e ? summary(e) : null);
    })
    .sort((a, b) =>
      (a.event?.startsAt ?? "").localeCompare(b.event?.startsAt ?? ""),
    );
}

/** The QR image, only for the ticket's owner. */
export async function getTicketQr(
  ticketId: string,
  userId: string,
): Promise<Buffer> {
  const ticket = await TicketModel.findById(ticketId);
  // 404 (not 403) for someone else's ticket: don't confirm that the id exists.
  if (!ticket || ticket.user.toString() !== userId)
    throw AppError.notFound("Ticket not found");
  return ticketQrPng(createTicketCode(ticket._id.toString()));
}

export type AttendeeDto = {
  ticketId: string;
  name: string;
  email: string;
  pricePaidKobo: number;
  purchasedAt: string;
  checkedIn: boolean;
  scannedAt: string | null;
};

/** "Creators can see ... those that have applied to their events". Owner only. */
export async function listAttendees(
  eventId: string,
  creatorId: string,
): Promise<Paginated<AttendeeDto>> {
  const event = await EventModel.findById(eventId);
  if (!event) throw AppError.notFound("Event not found");
  if (event.creator.toString() !== creatorId)
    throw AppError.forbidden("You can only view your own events' attendees");

  const tickets = await TicketModel.find({ event: event._id }).sort({
    createdAt: 1,
  });
  const users = await UserModel.find({
    _id: { $in: tickets.map((t) => t.user) },
  });
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  const items = tickets.map((t) => {
    const u = byId.get(t.user.toString());
    return {
      ticketId: t._id.toString(),
      name: u?.name ?? "(deleted user)",
      email: u?.email ?? "",
      pricePaidKobo: t.pricePaidKobo,
      purchasedAt: t.createdAt.toISOString(),
      checkedIn: t.scannedAt !== null,
      scannedAt: t.scannedAt?.toISOString() ?? null,
    };
  });
  return {
    items,
    meta: { page: 1, limit: items.length, total: items.length, totalPages: 1 },
  };
}

/** What door staff need to see after a scan. */
export type ScannedTicket = {
  ticketId: string;
  attendeeName: string;
  eventId: string;
  eventTitle: string;
  scannedAt: string | null;
};

/**
 * Every possible result of scanning a code at the door. The controller maps each `kind` to an
 * HTTP response with an exhaustive switch, as with payments.
 */
export type CheckInResult =
  | { kind: "checked_in"; ticket: ScannedTicket }
  | { kind: "already_checked_in"; ticket: ScannedTicket }
  | { kind: "wrong_event"; ticket: ScannedTicket }
  | { kind: "not_your_event" }
  | { kind: "invalid_code" }
  | { kind: "not_found" };

/**
 * Checks a ticket in, at most once.
 *
 * Order of checks:
 *  1. Signature: forged or edited codes are rejected without touching the database.
 *  2. Ownership: only the event's creator can check people in. Strangers learn nothing about
 *     the ticket, not even whose it is.
 *  3. Optional event lock: if staff picked "the event at this door", a valid ticket for a
 *     DIFFERENT event (even one of yours) is refused.
 *  4. Atomic "scan once": `scannedAt: null` in the filter and $set in the same operation.
 *     Two staff scanning the same ticket at the same instant: exactly one succeeds. (The same
 *     claim pattern as refresh tokens and payments.)
 */
export async function checkIn(params: {
  input: string;
  creatorId: string;
  eventId?: string | undefined;
}): Promise<CheckInResult> {
  const code = extractTicketCode(params.input);
  const parsed = code ? parseTicketCode(code) : { ok: false as const };
  if (!parsed.ok) return { kind: "invalid_code" };

  const ticket = await TicketModel.findById(parsed.ticketId);
  if (!ticket) return { kind: "not_found" }; // validly signed, but deleted since

  const [event, user] = await Promise.all([
    EventModel.findById(ticket.event),
    UserModel.findById(ticket.user),
  ]);
  if (!event || event.creator.toString() !== params.creatorId)
    return { kind: "not_your_event" };

  // `| undefined` because Mongoose types a field with `default: null` as possibly missing too:
  // documents saved before the field existed won't have it.
  const view = (scannedAt: Date | null | undefined): ScannedTicket => ({
    ticketId: ticket._id.toString(),
    attendeeName: user?.name ?? "(deleted user)",
    eventId: event._id.toString(),
    eventTitle: event.title,
    scannedAt: scannedAt?.toISOString() ?? null,
  });

  if (params.eventId && params.eventId !== event._id.toString()) {
    return { kind: "wrong_event", ticket: view(ticket.scannedAt) };
  }

  const claimed = await TicketModel.findOneAndUpdate(
    { _id: ticket._id, scannedAt: null },
    { $set: { scannedAt: new Date(), scannedBy: params.creatorId } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const current = await TicketModel.findById(ticket._id);
    return {
      kind: "already_checked_in",
      ticket: view(current?.scannedAt ?? null),
    };
  }
  await invalidateCreatorAnalytics(params.creatorId); // attendees changed
  return { kind: "checked_in", ticket: view(claimed.scannedAt) };
}

function summary(e: {
  title: string;
  startsAt: Date;
  venue: string;
  slug: string;
}): TicketDto["event"] {
  return {
    title: e.title,
    startsAt: e.startsAt.toISOString(),
    venue: e.venue,
    slug: e.slug,
  };
}

function isDuplicateKey(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    err.code === 11000
  );
}
