import { z } from "zod";
import { getAuthUser } from "../../middleware/auth";
import { validated } from "../../middleware/validate";
import type { ApiSuccess } from "../../types/api";
import { ObjectIdString } from "../events/events.schemas";
import * as analytics from "./analytics.service";

/** IANA timezone names ("Africa/Lagos", "Europe/London"), checked against what Node supports. */
export const TimeZone = z
  .string()
  .default("Africa/Lagos")
  .refine(
    (tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC",
    "must be an IANA timezone, e.g. Africa/Lagos",
  );

export const overview = validated({}, async (req, res) => {
  const body: ApiSuccess<analytics.AnalyticsOverview> = {
    data: await analytics.getOverview(getAuthUser(req).id),
  };
  res.json(body);
});

export const events = validated({}, async (req, res) => {
  const body: ApiSuccess<analytics.EventStats[]> = {
    data: await analytics.listEventStats(getAuthUser(req).id),
  };
  res.json(body);
});

export const event = validated(
  {
    params: z.object({ id: ObjectIdString }),
    query: z.object({ tz: TimeZone }),
  },
  async (req, res) => {
    const body: ApiSuccess<analytics.EventAnalytics> = {
      data: await analytics.getEventAnalytics(
        getAuthUser(req).id,
        req.valid.params.id,
        req.valid.query.tz,
      ),
    };
    res.json(body);
  },
);
