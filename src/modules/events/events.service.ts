import { randomBytes } from "node:crypto";
import { bumpVersion, cached, invalidate, readVersion } from "../../lib/cache";
import type { Paginated } from "../../types/api";
import { AppError } from "../../utils/AppError";
import {
  onEventOffsetsChanged,
  onEventRescheduled,
} from "../reminders/reminders.service";
import {
  EventModel,
  toEventDto,
  type EventDocument,
  type EventDto,
} from "./event.model";
import type {
  CreateEventInput,
  ListEventsInput,
  PaginationInput,
  UpdateEventInput,
} from "./events.schemas";

/**
 * Cache keys and TTLs in one place.
 *
 * Detail pages: one key per event, deleted when that event changes.
 *
 * Listings are harder: one change can affect MANY cached pages (every page/category combo).
 * Finding and deleting them all would need a Redis SCAN. Instead each list key includes a
 * *version number*, and any write bumps the version (INCR, one command). Old keys are simply
 * never read again and expire on their own after LIST_TTL. Invalidation is O(1), whatever
 * the number of cached pages.
 */
const LIST_TTL_SECONDS = 60;
const DETAIL_TTL_SECONDS = 300;
const keys = {
  listVersion: "events:list:version",
  list: (version: string, q: ListEventsInput) =>
    `events:list:v${version}:p${q.page}:l${q.limit}:c${q.category ?? "all"}`,
  detail: (idOrSlug: string) => `events:detail:${idOrSlug}`,
};

const OBJECT_ID = /^[a-f\d]{24}$/i;

/**
 * Clear everything a changed event could appear in: its detail page and every listing.
 * Exported because selling a ticket changes `seatsLeft`, so the payments module calls it too.
 */
export async function invalidateEvent(
  event: Pick<EventDocument, "_id" | "slug">,
): Promise<void> {
  await invalidate([
    keys.detail(event._id.toString()),
    keys.detail(event.slug),
  ]);
  await bumpVersion(keys.listVersion);
}

/** Public: upcoming events, soonest first. Cached for 60 s. */
export async function listUpcoming(
  query: ListEventsInput,
): Promise<Paginated<EventDto>> {
  const version = await readVersion(keys.listVersion);

  return cached(keys.list(version, query), LIST_TTL_SECONDS, async () => {
    const filter = {
      startsAt: { $gte: new Date() },
      // Spreading `false` adds nothing, so `category` only appears in the filter when given.
      ...(query.category && { category: query.category }),
    };
    // Two independent queries, so run them in parallel rather than one after the other.
    const [events, total] = await Promise.all([
      EventModel.find(filter)
        .sort({ startsAt: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
      EventModel.countDocuments(filter),
    ]);
    return {
      items: events.map(toEventDto),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  });
}

/** Public: one event by id or slug. Cached for 5 min. Not-found is NOT cached (load throws). */
export async function getEvent(idOrSlug: string): Promise<EventDto> {
  return cached(keys.detail(idOrSlug), DETAIL_TTL_SECONDS, async () => {
    const event = OBJECT_ID.test(idOrSlug)
      ? await EventModel.findById(idOrSlug)
      : await EventModel.findOne({ slug: idOrSlug.toLowerCase() });
    if (!event) throw AppError.notFound("Event not found");
    return toEventDto(event);
  });
}

export async function createEvent(
  creatorId: string,
  input: CreateEventInput,
): Promise<EventDto> {
  const event = await EventModel.create({
    ...input,
    creator: creatorId,
    slug: makeSlug(input.title),
  });
  await bumpVersion(keys.listVersion); // a new event can appear in listings
  return toEventDto(event);
}

/** Loads an event and checks the caller owns it: 404 if it doesn't exist, 403 if it isn't theirs. */
async function findOwnedEvent(
  eventId: string,
  userId: string,
): Promise<EventDocument> {
  const event = await EventModel.findById(eventId);
  if (!event) throw AppError.notFound("Event not found");
  if (event.creator.toString() !== userId)
    throw AppError.forbidden("You can only manage your own events");
  return event;
}

export async function updateEvent(
  eventId: string,
  userId: string,
  input: UpdateEventInput,
): Promise<EventDto> {
  const event = await findOwnedEvent(eventId, userId);

  // Rules that depend on stored values, checked against the merged result.
  const startsAt = input.startsAt ?? event.startsAt;
  const endsAt = input.endsAt === undefined ? event.endsAt : input.endsAt;
  if (input.startsAt && input.startsAt <= new Date()) {
    throw AppError.badRequest("startsAt must be in the future");
  }
  if (endsAt && endsAt <= startsAt)
    throw AppError.badRequest("endsAt must be after startsAt");
  if (input.capacity !== undefined && input.capacity < event.ticketsSold) {
    throw AppError.conflict(
      `Capacity can't be lower than the ${event.ticketsSold} tickets already sold`,
    );
  }

  event.set(input);
  await event.save();
  await invalidateEvent(event);

  // Keep ticket holders' reminders in step with the event.
  if (input.startsAt) await onEventRescheduled(event._id, event.startsAt);
  if (input.reminderOffsetsMinutes) await onEventOffsetsChanged(event);
  return toEventDto(event);
}

export async function deleteEvent(
  eventId: string,
  userId: string,
): Promise<void> {
  const event = await findOwnedEvent(eventId, userId);
  if (event.ticketsSold > 0) {
    throw AppError.conflict("This event has sold tickets and can't be deleted");
  }
  await event.deleteOne();
  await invalidateEvent(event);
}

/**
 * A creator's own events (past and future), newest first. Deliberately NOT cached: an owner
 * expects an edit to show immediately, and this page gets far less traffic than the public list.
 */
export async function listMine(
  creatorId: string,
  query: PaginationInput,
): Promise<Paginated<EventDto>> {
  const filter = { creator: creatorId };
  const [events, total] = await Promise.all([
    EventModel.find(filter)
      .sort({ startsAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit),
    EventModel.countDocuments(filter),
  ]);
  return {
    items: events.map(toEventDto),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

/** "Afrobeats Night: Lagos!" -> "afrobeats-night-lagos-3f9a1c". The suffix keeps slugs unique. */
function makeSlug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents: "café" -> "cafe"
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "event"}-${randomBytes(3).toString("hex")}`;
}
