import type { Types } from "mongoose";
import { AppError } from "../../utils/AppError";
import { EventModel } from "../events/event.model";
import type { Notifier } from "../notifications/notifier";
import { TicketModel } from "../tickets/ticket.model";
import { UserModel } from "../users/user.model";
import {
  ReminderModel,
  toReminderDto,
  type ReminderDto,
} from "./reminder.model";

const MINUTE_MS = 60_000;
const MAX_PERSONAL_REMINDERS = 5;

type EventTiming = {
  _id: Types.ObjectId;
  startsAt: Date;
  reminderOffsetsMinutes: number[];
};
type TicketRef = {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  muteCreatorReminders?: boolean | null;
};

/**
 * Makes a ticket's CREATOR reminders match the event's current offsets.
 * Called when a ticket is issued, when the creator changes the offsets, and on unmute.
 *  - Already-sent reminders are kept and never re-sent.
 *  - Unsent ones (pending, cancelled, failed) are replaced with a fresh set.
 *  - Offsets whose time has already passed are skipped, so a ticket bought 2 hours before the
 *    event doesn't get an instant "1 week to go" email.
 * The eventee's own reminders are never touched here.
 */
export async function syncCreatorReminders(
  ticket: TicketRef,
  event: EventTiming,
): Promise<void> {
  const sent = await ReminderModel.find({
    ticket: ticket._id,
    source: "creator",
    status: "sent",
  }).select("offsetMinutes");
  const alreadySent = new Set(sent.map((r) => r.offsetMinutes));
  // 'sending' is deliberately excluded: the worker owns those right now.
  await ReminderModel.deleteMany({
    ticket: ticket._id,
    source: "creator",
    status: { $in: ["pending", "cancelled", "failed"] },
  });
  if (ticket.muteCreatorReminders) return;

  const now = Date.now();
  const fresh = event.reminderOffsetsMinutes
    .filter((offset) => !alreadySent.has(offset))
    .map((offset) => ({
      offset,
      sendAt: new Date(event.startsAt.getTime() - offset * MINUTE_MS),
    }))
    .filter(({ sendAt }) => sendAt.getTime() > now);

  if (fresh.length > 0) {
    await ReminderModel.insertMany(
      fresh.map(({ offset, sendAt }) => ({
        event: event._id,
        ticket: ticket._id,
        user: ticket.user,
        source: "creator",
        offsetMinutes: offset,
        sendAt,
      })),
    );
  }
}

/** The creator changed the event's default offsets: re-sync every ticket holder. */
export async function onEventOffsetsChanged(event: EventTiming): Promise<void> {
  const tickets = await TicketModel.find({ event: event._id }).select(
    "user muteCreatorReminders",
  );
  for (const ticket of tickets) await syncCreatorReminders(ticket, event);
}

/**
 * The event was rescheduled: recompute every pending sendAt from its offset in ONE database
 * command. The update is an *aggregation pipeline* (the array form), which lets $set compute
 * each document's new value from its own fields: newStart - offsetMinutes * 60000. Without it,
 * we'd load every reminder into Node and save them back one by one.
 */
export async function onEventRescheduled(
  eventId: Types.ObjectId,
  newStartsAt: Date,
): Promise<void> {
  await ReminderModel.updateMany(
    { event: eventId, status: "pending" },
    [
      {
        $set: {
          sendAt: {
            $subtract: [
              newStartsAt,
              { $multiply: ["$offsetMinutes", MINUTE_MS] },
            ],
          },
        },
      },
    ],
    // Mongoose 9 refuses array (pipeline) updates unless you opt in, so a plain object update
    // can't be mistaken for one by accident.
    { updatePipeline: true },
  );
}

// ---------- Eventee's own reminders ----------

/** Loads a ticket and checks the caller owns it (404 otherwise: don't confirm it exists). */
async function ownedTicket(ticketId: string, userId: string) {
  const ticket = await TicketModel.findById(ticketId);
  if (!ticket || ticket.user.toString() !== userId)
    throw AppError.notFound("Ticket not found");
  const event = await EventModel.findById(ticket.event);
  if (!event) throw AppError.notFound("Event not found");
  return { ticket, event };
}

export type ReminderList = {
  muteCreatorReminders: boolean;
  items: ReminderDto[];
};

export async function listForTicket(
  ticketId: string,
  userId: string,
): Promise<ReminderList> {
  const { ticket } = await ownedTicket(ticketId, userId);
  const reminders = await ReminderModel.find({
    ticket: ticket._id,
    status: { $ne: "cancelled" },
  }).sort({ sendAt: 1 });
  return {
    muteCreatorReminders: ticket.muteCreatorReminders,
    items: reminders.map(toReminderDto),
  };
}

/**
 * The eventee adds a reminder, either as an offset ("2 hours before") or an exact time
 * ("Dec 28, 4pm"). An exact time is converted to an offset, so it ALSO moves if the event is
 * rescheduled: "2 hours before" stays 2 hours before.
 */
export async function addPersonalReminder(
  ticketId: string,
  userId: string,
  input: { offsetMinutes: number } | { remindAt: Date },
): Promise<ReminderDto> {
  const { ticket, event } = await ownedTicket(ticketId, userId);

  // `"remindAt" in input` is an *in-operator narrowing*: TS knows which union member we have.
  const offsetMinutes =
    "remindAt" in input
      ? Math.round(
          (event.startsAt.getTime() - input.remindAt.getTime()) / MINUTE_MS,
        )
      : input.offsetMinutes;
  const sendAt = new Date(event.startsAt.getTime() - offsetMinutes * MINUTE_MS);

  if (offsetMinutes < 1)
    throw AppError.badRequest("A reminder must be before the event starts");
  if (sendAt.getTime() <= Date.now())
    throw AppError.badRequest("That reminder time has already passed");

  const count = await ReminderModel.countDocuments({
    ticket: ticket._id,
    source: "eventee",
    status: "pending",
  });
  if (count >= MAX_PERSONAL_REMINDERS)
    throw AppError.conflict(
      `You can have at most ${MAX_PERSONAL_REMINDERS} reminders per ticket`,
    );
  if (
    await ReminderModel.exists({
      ticket: ticket._id,
      source: "eventee",
      status: "pending",
      offsetMinutes,
    })
  ) {
    throw AppError.conflict("You already have a reminder at that time");
  }

  const reminder = await ReminderModel.create({
    event: event._id,
    ticket: ticket._id,
    user: ticket.user,
    source: "eventee",
    offsetMinutes,
    sendAt,
  });
  return toReminderDto(reminder);
}

export async function deletePersonalReminder(
  ticketId: string,
  reminderId: string,
  userId: string,
): Promise<void> {
  const { ticket } = await ownedTicket(ticketId, userId);
  const result = await ReminderModel.deleteOne({
    _id: reminderId,
    ticket: ticket._id,
    source: "eventee",
    status: "pending",
  });
  // Creator reminders can't be deleted one by one (mute them instead); sent ones are history.
  if (result.deletedCount === 0)
    throw AppError.notFound(
      "Reminder not found (only your own pending reminders can be deleted)",
    );
}

/** Mute or unmute the creator's default reminders for this one ticket. */
export async function setCreatorRemindersMuted(
  ticketId: string,
  userId: string,
  muted: boolean,
): Promise<ReminderList> {
  const { ticket, event } = await ownedTicket(ticketId, userId);
  ticket.muteCreatorReminders = muted;
  await ticket.save();
  await syncCreatorReminders(ticket, event); // muted: removes unsent ones; unmuted: recreates them
  return listForTicket(ticketId, userId);
}

// ---------- The worker ----------

const MAX_ATTEMPTS = 3;
const STALE_CLAIM_MS = 10 * MINUTE_MS;

/**
 * The worker only needs `notify`, so that's all it asks for. `Pick<Notifier, "notify">` means
 * "any object with Notifier's notify method". Accepting the Notifier class itself would force
 * tests to build a real one: a class with private fields only accepts genuine instances.
 */
type NotifyFn = Pick<Notifier, "notify">;

export type ProcessSummary = {
  sent: number;
  cancelled: number;
  retried: number;
  failed: number;
};

/**
 * Sends every reminder that is due. Run every minute by the scheduler; tests call it directly
 * with a fake notifier and a chosen `now`.
 *
 * Each reminder is CLAIMED atomically (pending -> sending) before it's sent, the same pattern as
 * payments and check-in. If two workers run at once (two instances, or an overlapping tick), each
 * reminder goes to exactly one of them, so nobody gets the same reminder twice.
 */
export async function processDueReminders(
  notifier: NotifyFn,
  now = new Date(),
  batchSize = 100,
): Promise<ProcessSummary> {
  const summary: ProcessSummary = {
    sent: 0,
    cancelled: 0,
    retried: 0,
    failed: 0,
  };

  // A worker that crashed mid-send leaves reminders stuck in 'sending': hand them back.
  await ReminderModel.updateMany(
    {
      status: "sending",
      claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) },
    },
    { $set: { status: "pending" } },
  );

  for (let i = 0; i < batchSize; i++) {
    const reminder = await ReminderModel.findOneAndUpdate(
      { status: "pending", sendAt: { $lte: now } },
      { $set: { status: "sending", claimedAt: now } },
      { sort: { sendAt: 1 }, returnDocument: "after" },
    );
    if (!reminder) break; // nothing else is due

    try {
      const [event, user] = await Promise.all([
        EventModel.findById(reminder.event),
        UserModel.findById(reminder.user),
      ]);
      // Late reminders (e.g. the server was down) are still worth sending, unless the event has started.
      if (!event || !user || event.startsAt <= now) {
        await ReminderModel.updateOne(
          { _id: reminder._id },
          {
            status: "cancelled",
            lastError: "event started or no longer exists",
          },
        );
        summary.cancelled++;
        continue;
      }

      await notifier.notify({
        user: { id: user._id.toString(), email: user.email },
        type: "event_reminder",
        title: `Reminder: ${event.title} ${describeTimeUntil(event.startsAt, now)}`,
        body:
          `Hi ${user.name},\n\n${event.title} starts ${describeTimeUntil(event.startsAt, now)}, ` +
          `on ${event.startsAt.toUTCString()}, at ${event.venue}.\n\n` +
          `Your ticket's QR code is in the Eventful app under "My tickets". See you there!`,
        eventId: event._id.toString(),
      });
      await ReminderModel.updateOne(
        { _id: reminder._id },
        { status: "sent", sentAt: new Date() },
      );
      summary.sent++;
    } catch (err) {
      // Retry with backoff (5, then 10 minutes), then give up.
      const attempts = reminder.attempts + 1;
      const giveUp = attempts >= MAX_ATTEMPTS;
      await ReminderModel.updateOne(
        { _id: reminder._id },
        {
          status: giveUp ? "failed" : "pending",
          attempts,
          lastError: (err as Error).message,
          ...(giveUp
            ? {}
            : { sendAt: new Date(now.getTime() + attempts * 5 * MINUTE_MS) }),
        },
      );
      if (giveUp) summary.failed++;
      else summary.retried++;
    }
  }
  return summary;
}

/** "in 1 day", "in 3 hours", "in 25 minutes": worked out at send time, from the real start. */
export function describeTimeUntil(startsAt: Date, now: Date): string {
  const minutes = Math.max(
    0,
    Math.round((startsAt.getTime() - now.getTime()) / MINUTE_MS),
  );
  const plural = (n: number, unit: string) =>
    `in ${n} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes >= 2 * 24 * 60)
    return plural(Math.round(minutes / (24 * 60)), "day");
  if (minutes >= 90) return plural(Math.round(minutes / 60), "hour");
  return plural(minutes, "minute");
}

/**
 * Runs processDueReminders every `intervalSeconds`. Returns a stop function for shutdown.
 * `running` stops ticks overlapping if one run takes longer than the interval.
 */
export function startReminderScheduler(
  notifier: NotifyFn,
  intervalSeconds: number,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const s = await processDueReminders(notifier);
      if (s.sent || s.failed || s.retried)
        console.log(`Reminders: ${JSON.stringify(s)}`);
    } catch (err) {
      console.error("Reminder worker error:", (err as Error).message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalSeconds * 1000);
  timer.unref(); // don't keep the process alive just for this timer
  void tick(); // catch up straight away on start-up
  return () => clearInterval(timer);
}
