import {
  Schema,
  model,
  type HydratedDocument,
  type InferSchemaType,
} from "mongoose";
import { env } from "../../config/env";

export const EVENT_CATEGORIES = [
  "concert",
  "theater",
  "sports",
  "cultural",
  "conference",
  "other",
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

const eventSchema = new Schema(
  {
    creator: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, required: true, maxlength: 5000 },
    category: { type: String, enum: EVENT_CATEGORIES, required: true },
    venue: { type: String, required: true, trim: true, maxlength: 200 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, default: null },
    // Money is stored as an integer number of kobo (₦1 = 100 kobo), never as a float.
    // 0.1 + 0.2 !== 0.3 in floating point; integers have no rounding errors. Paystack also
    // expects amounts in kobo, so no conversion is needed at payment time.
    priceKobo: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ["NGN"], default: "NGN" },
    capacity: { type: Number, required: true, min: 1 },
    // A counter, updated atomically when a ticket is confirmed (step 4). Kept on the event
    // so "seats left" doesn't need a count over the tickets collection on every page view.
    ticketsSold: { type: Number, default: 0, min: 0 },
    // Human-readable, unique id for share links (/events/afrobeats-night-3f9a1c).
    slug: { type: String, required: true, unique: true },
    coverImageUrl: { type: String, default: null },
    // Creator's default reminders, in minutes before startsAt (step 6). Stored as offsets,
    // not dates, so rescheduling the event moves every reminder with it.
    reminderOffsetsMinutes: { type: [Number], default: [] },
  },
  { timestamps: true },
);

/**
 * Compound index for the public listing ("upcoming events, optionally in one category,
 * soonest first"). Field order follows MongoDB's ESR rule: Equality fields first (category),
 * then Sort/Range fields (startsAt). A separate startsAt index covers listings without a
 * category.
 */
eventSchema.index({ category: 1, startsAt: 1 });
eventSchema.index({ startsAt: 1 });

export type Event = InferSchemaType<typeof eventSchema>;
export type EventDocument = HydratedDocument<Event>;
export const EventModel = model("Event", eventSchema);

/**
 * The API's view of an event. Dates are ISO strings (not Date objects) because this is what
 * goes over the wire AND into the cache: both are JSON. With string dates, a cached EventDto
 * is identical to a fresh one. A `type` alias, not an interface, so it satisfies the cache's
 * JsonValue constraint.
 */
export type EventDto = {
  id: string;
  creatorId: string;
  title: string;
  description: string;
  category: EventCategory;
  venue: string;
  startsAt: string;
  endsAt: string | null;
  priceKobo: number;
  currency: "NGN";
  capacity: number;
  ticketsSold: number;
  seatsLeft: number;
  isSoldOut: boolean;
  slug: string;
  /** Public page for this event, with link previews: what creators and eventees share. */
  shareUrl: string;
  coverImageUrl: string | null;
  reminderOffsetsMinutes: number[];
  createdAt: string;
  updatedAt: string;
};

export function toEventDto(e: EventDocument): EventDto {
  const seatsLeft = Math.max(0, e.capacity - e.ticketsSold);
  return {
    id: e._id.toString(),
    creatorId: e.creator.toString(),
    title: e.title,
    description: e.description,
    category: e.category,
    venue: e.venue,
    startsAt: e.startsAt.toISOString(),
    endsAt: e.endsAt ? e.endsAt.toISOString() : null,
    priceKobo: e.priceKobo,
    currency: "NGN",
    capacity: e.capacity,
    ticketsSold: e.ticketsSold,
    seatsLeft,
    isSoldOut: seatsLeft === 0,
    slug: e.slug,
    shareUrl: eventShareUrl(e.slug),
    coverImageUrl: e.coverImageUrl ?? null,
    reminderOffsetsMinutes: [...e.reminderOffsetsMinutes],
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

/** The public, shareable address of an event: APP_BASE_URL/e/<slug>. */
export function eventShareUrl(slug: string): string {
  return new URL(`/e/${encodeURIComponent(slug)}`, env.APP_BASE_URL).toString();
}
