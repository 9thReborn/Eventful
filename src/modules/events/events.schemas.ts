import { z } from "zod";
import { EVENT_CATEGORIES } from "./event.model";

/** A 24-hex-char MongoDB ObjectId. A bad id gives a clean 400, not a Mongoose CastError (500). */
export const ObjectIdString = z
  .string()
  .regex(/^[a-f\d]{24}$/i, "must be a valid id");

/**
 * Strict ISO-8601 with a timezone ("2026-12-25T18:00:00+01:00" or "...Z"), turned into a Date.
 * Not z.coerce.date(): coerce accepts almost anything (`null` becomes 1 Jan 1970, "12/25" is
 * read differently by different engines). For event times we want one unambiguous format.
 */
const IsoDateTime = z.iso
  .datetime({ offset: true })
  .transform((s) => new Date(s));

const MAX_OFFSET_MINUTES = 60 * 24 * 60; // 60 days

/** Up to 5 reminders, each 5 min to 60 days before the event. Deduplicated, largest first. */
export const ReminderOffsets = z
  .array(z.number().int().min(5).max(MAX_OFFSET_MINUTES))
  .max(5)
  .transform((offsets) => [...new Set(offsets)].sort((a, b) => b - a));

/** The editable fields, without cross-field rules, so Create and Update can both reuse it. */
const EventFields = z.object({
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().min(10).max(5000),
  category: z.enum(EVENT_CATEGORIES),
  venue: z.string().trim().min(2).max(200),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime.nullable().optional(),
  priceKobo: z.number().int("must be a whole number of kobo").min(0),
  capacity: z.number().int().min(1).max(1_000_000),
  // http(s) only: `javascript:alert(1)` is a syntactically valid URL, and escaping can't help
  // when the danger is the scheme itself. This URL is placed in the public share page's HTML.
  coverImageUrl: z
    .url({ protocol: /^https?$/ })
    .nullable()
    .optional(),
  reminderOffsetsMinutes: ReminderOffsets.optional(),
});

/**
 * Cross-field rules go in .refine(), which runs after every field has parsed. `path` attaches
 * the error to a field, so the 400 response says which field to fix.
 */
export const CreateEventSchema = EventFields.refine(
  (e) => e.startsAt > new Date(),
  {
    path: ["startsAt"],
    message: "must be in the future",
  },
).refine((e) => !e.endsAt || e.endsAt > e.startsAt, {
  path: ["endsAt"],
  message: "must be after startsAt",
});

/**
 * .partial() makes every field optional, for PATCH. It's built from EventFields (no refines):
 * date rules on an update depend on the values ALREADY stored (e.g. only endsAt is sent), so
 * the service checks them against the merged result.
 */
export const UpdateEventSchema = EventFields.partial().refine(
  (u) => Object.keys(u).length > 0,
  {
    message: "provide at least one field to update",
  },
);

export const EventIdParams = z.object({ id: ObjectIdString });
export const EventLookupParams = z.object({
  idOrSlug: z.string().trim().min(1).max(200),
});

// Query strings are always strings, hence z.coerce for numbers.
export const PaginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const ListEventsQuery = PaginationQuery.extend({
  category: z.enum(EVENT_CATEGORIES).optional(),
});

export type CreateEventInput = z.infer<typeof CreateEventSchema>;
export type UpdateEventInput = z.infer<typeof UpdateEventSchema>;
export type ListEventsInput = z.infer<typeof ListEventsQuery>;
export type PaginationInput = z.infer<typeof PaginationQuery>;
