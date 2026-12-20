import { Types } from "mongoose";
import { z } from "zod";
import { bumpVersion, cached, readVersion } from "../../lib/cache";
import { AppError } from "../../utils/AppError";
import { EventModel } from "../events/event.model";
import { TicketModel } from "../tickets/ticket.model";

/**
 * Creator analytics, computed with MongoDB aggregation pipelines: the database does the
 * counting and summing, and only small result rows come back to Node.
 *
 * Caching: results are cached for 60 s, with a per-creator *version* in the key (the same trick
 * as event listings). Anything that changes the numbers (a ticket issued, a check-in) bumps that
 * creator's version, so a creator watching their dashboard during check-in sees changes
 * straight away, while repeated dashboard loads in between are served from Redis.
 */
const TTL_SECONDS = 60;
const versionKey = (creatorId: string) => `analytics:v:${creatorId}`;

export async function invalidateCreatorAnalytics(
  creatorId: string,
): Promise<void> {
  await bumpVersion(versionKey(creatorId));
}

async function cacheKey(creatorId: string, name: string): Promise<string> {
  return `analytics:${creatorId}:v${await readVersion(versionKey(creatorId))}:${name}`;
}

/** Share of ticket holders who actually showed up, as a percentage with one decimal. */
const rate = (checkedIn: number, sold: number) =>
  sold === 0 ? 0 : Math.round((checkedIn / sold) * 1000) / 10;

/**
 * aggregate<T>() is NOT type-checked: the T is just a promise you make, exactly like `as T`.
 * A typo in a $group field name would silently give `undefined` while TypeScript says `number`.
 * So aggregation output goes through Zod too: parse, don't cast, applies to our own database.
 */
const StatsRow = z.object({
  sold: z.number(),
  checkedIn: z.number(),
  revenueKobo: z.number(),
});

// ---------- Overview: all-time totals across all the creator's events ----------

export type AnalyticsOverview = {
  events: { total: number; upcoming: number };
  ticketsSold: number;
  attendees: number; // tickets scanned at the door
  uniqueEventees: number; // different people who bought at least one ticket
  checkInRate: number;
  revenueKobo: number;
};

export async function getOverview(
  creatorId: string,
): Promise<AnalyticsOverview> {
  return cached(
    await cacheKey(creatorId, "overview"),
    TTL_SECONDS,
    async () => {
      const creator = new Types.ObjectId(creatorId); // aggregate() doesn't cast strings (step 4)

      const [facets, totalEvents, upcomingEvents] = await Promise.all([
        // $facet runs several pipelines over the same matched tickets in ONE query.
        TicketModel.aggregate([
          { $match: { creator } },
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    sold: { $sum: 1 },
                    checkedIn: {
                      $sum: { $cond: [{ $ne: ["$scannedAt", null] }, 1, 0] },
                    },
                    revenueKobo: { $sum: "$pricePaidKobo" },
                  },
                },
              ],
              // Distinct buyers: group by user, then count the groups. Unlike $addToSet, this
              // never builds one giant array in memory, so it scales to any number of buyers.
              uniqueEventees: [
                { $group: { _id: "$user" } },
                { $count: "count" },
              ],
            },
          },
        ]),
        EventModel.countDocuments({ creator }),
        EventModel.countDocuments({ creator, startsAt: { $gte: new Date() } }),
      ]);

      const parsed = z
        .object({
          totals: z.array(StatsRow.extend({ _id: z.null() })),
          uniqueEventees: z.array(z.object({ count: z.number() })),
        })
        .parse(facets[0]);
      const totals = parsed.totals[0] ?? {
        sold: 0,
        checkedIn: 0,
        revenueKobo: 0,
      };

      return {
        events: { total: totalEvents, upcoming: upcomingEvents },
        ticketsSold: totals.sold,
        attendees: totals.checkedIn,
        uniqueEventees: parsed.uniqueEventees[0]?.count ?? 0,
        checkInRate: rate(totals.checkedIn, totals.sold),
        revenueKobo: totals.revenueKobo,
      };
    },
  );
}

// ---------- Per event: one row for EVERY event, including ones with no sales yet ----------

export type EventStats = {
  eventId: string;
  title: string;
  startsAt: string;
  capacity: number;
  ticketsSold: number;
  attendees: number;
  checkInRate: number;
  revenueKobo: number;
  seatsLeft: number;
};

const EventStatsRow = z.object({
  _id: z.instanceof(Types.ObjectId),
  title: z.string(),
  startsAt: z.date(),
  capacity: z.number(),
  stats: z.array(StatsRow.extend({ _id: z.null() })),
});

/**
 * Starts from EVENTS (not tickets) and $lookup's each event's tickets, so an event with zero
 * sales still gets a row of zeros. Grouping tickets by event would simply leave it out.
 * The $lookup's inner pipeline aggregates inside the join, so only counts come back, never the
 * ticket documents themselves. It uses the tickets' (event, user) index.
 */
function eventStatsPipeline(match: Record<string, unknown>) {
  return [
    { $match: match },
    { $sort: { startsAt: -1 as const } },
    {
      $lookup: {
        from: TicketModel.collection.name,
        let: { eventId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$event", "$$eventId"] } } },
          {
            $group: {
              _id: null,
              sold: { $sum: 1 },
              checkedIn: {
                $sum: { $cond: [{ $ne: ["$scannedAt", null] }, 1, 0] },
              },
              revenueKobo: { $sum: "$pricePaidKobo" },
            },
          },
        ],
        as: "stats",
      },
    },
    { $project: { title: 1, startsAt: 1, capacity: 1, stats: 1 } },
  ];
}

function toEventStats(row: z.infer<typeof EventStatsRow>): EventStats {
  const s = row.stats[0] ?? { sold: 0, checkedIn: 0, revenueKobo: 0 };
  return {
    eventId: row._id.toString(),
    title: row.title,
    startsAt: row.startsAt.toISOString(),
    capacity: row.capacity,
    ticketsSold: s.sold,
    attendees: s.checkedIn,
    checkInRate: rate(s.checkedIn, s.sold),
    revenueKobo: s.revenueKobo,
    seatsLeft: Math.max(0, row.capacity - s.sold),
  };
}

export async function listEventStats(creatorId: string): Promise<EventStats[]> {
  return cached(await cacheKey(creatorId, "events"), TTL_SECONDS, async () => {
    const rows = await EventModel.aggregate(
      eventStatsPipeline({ creator: new Types.ObjectId(creatorId) }),
    );
    return z.array(EventStatsRow).parse(rows).map(toEventStats);
  });
}

// ---------- One event in detail, with daily sales for a chart ----------

export type EventAnalytics = EventStats & {
  salesByDay: { date: string; tickets: number; revenueKobo: number }[];
  checkInsByHour: { hour: string; count: number }[];
};

export async function getEventAnalytics(
  creatorId: string,
  eventId: string,
  timezone: string,
): Promise<EventAnalytics> {
  const event = await EventModel.findById(eventId).select("creator");
  if (!event) throw AppError.notFound("Event not found");
  if (event.creator.toString() !== creatorId)
    throw AppError.forbidden("You can only view analytics for your own events");

  return cached(
    await cacheKey(creatorId, `event:${eventId}:${timezone}`),
    TTL_SECONDS,
    async () => {
      const id = new Types.ObjectId(eventId);
      const [rows, sales, checkIns] = await Promise.all([
        EventModel.aggregate(eventStatsPipeline({ _id: id })),
        // Group by calendar day IN THE CREATOR'S TIMEZONE: a sale at 00:30 in Lagos is 23:30 UTC
        // the day before, so grouping in UTC would put it on the wrong day.
        TicketModel.aggregate([
          { $match: { event: id } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone,
                },
              },
              tickets: { $sum: 1 },
              revenueKobo: { $sum: "$pricePaidKobo" },
            },
          },
          { $sort: { _id: 1 } },
        ]),
        // Arrivals per hour on the day: useful for staffing the door next time.
        TicketModel.aggregate([
          { $match: { event: id, scannedAt: { $ne: null } } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d %H:00",
                  date: "$scannedAt",
                  timezone,
                },
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ]),
      ]);

      const [row] = z.array(EventStatsRow).parse(rows);
      if (!row) throw AppError.notFound("Event not found");
      return {
        ...toEventStats(row),
        salesByDay: z
          .array(
            z.object({
              _id: z.string(),
              tickets: z.number(),
              revenueKobo: z.number(),
            }),
          )
          .parse(sales)
          .map((d) => ({
            date: d._id,
            tickets: d.tickets,
            revenueKobo: d.revenueKobo,
          })),
        checkInsByHour: z
          .array(z.object({ _id: z.string(), count: z.number() }))
          .parse(checkIns)
          .map((h) => ({ hour: h._id, count: h.count })),
      };
    },
  );
}
