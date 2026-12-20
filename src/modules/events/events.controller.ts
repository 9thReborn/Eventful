import { getAuthUser } from "../../middleware/auth";
import { validated } from "../../middleware/validate";
import type { ApiSuccess, Paginated } from "../../types/api";
import type { EventDto } from "./event.model";
import {
  CreateEventSchema,
  EventIdParams,
  EventLookupParams,
  ListEventsQuery,
  PaginationQuery,
  UpdateEventSchema,
} from "./events.schemas";
import * as eventsService from "./events.service";
import { buildShareLinks, type ShareLinks } from "./share";

export const list = validated({ query: ListEventsQuery }, async (req, res) => {
  const body: ApiSuccess<Paginated<EventDto>> = {
    data: await eventsService.listUpcoming(req.valid.query),
  };
  res.json(body);
});

export const getOne = validated(
  { params: EventLookupParams },
  async (req, res) => {
    const body: ApiSuccess<EventDto> = {
      data: await eventsService.getEvent(req.valid.params.idOrSlug),
    };
    res.json(body);
  },
);

export const mine = validated({ query: PaginationQuery }, async (req, res) => {
  const user = getAuthUser(req);
  const body: ApiSuccess<Paginated<EventDto>> = {
    data: await eventsService.listMine(user.id, req.valid.query),
  };
  res.json(body);
});

export const create = validated(
  { body: CreateEventSchema },
  async (req, res) => {
    const user = getAuthUser(req);
    const body: ApiSuccess<EventDto> = {
      data: await eventsService.createEvent(user.id, req.valid.body),
    };
    res.status(201).json(body);
  },
);

// Two schemas at once: params AND body are both validated and typed.
export const update = validated(
  { params: EventIdParams, body: UpdateEventSchema },
  async (req, res) => {
    const user = getAuthUser(req);
    const event = await eventsService.updateEvent(
      req.valid.params.id,
      user.id,
      req.valid.body,
    );
    const body: ApiSuccess<EventDto> = { data: event };
    res.json(body);
  },
);

export const remove = validated({ params: EventIdParams }, async (req, res) => {
  await eventsService.deleteEvent(req.valid.params.id, getAuthUser(req).id);
  res.status(204).end();
});

/** Ready-made share links for any frontend (public: sharing isn't restricted to one role). */
export const share = validated(
  { params: EventLookupParams },
  async (req, res) => {
    const event = await eventsService.getEvent(req.valid.params.idOrSlug);
    const body: ApiSuccess<ShareLinks> = { data: buildShareLinks(event) };
    res.json(body);
  },
);
