import { getAuthUser } from "../../middleware/auth";
import { validated } from "../../middleware/validate";
import type { ApiSuccess, Paginated } from "../../types/api";
import { z } from "zod";
import { EventIdParams, ObjectIdString } from "../events/events.schemas";
import * as tickets from "./tickets.service";

const TicketIdParams = z.object({ id: ObjectIdString });

export const mine = validated({}, async (req, res) => {
  const body: ApiSuccess<tickets.TicketDto[]> = {
    data: await tickets.listMyTickets(getAuthUser(req).id),
  };
  res.json(body);
});

export const qr = validated({ params: TicketIdParams }, async (req, res) => {
  const png = await tickets.getTicketQr(
    req.valid.params.id,
    getAuthUser(req).id,
  );
  // A ticket's QR never changes, but it's personal: the browser may cache it, shared caches may not.
  res.type("png").set("Cache-Control", "private, max-age=86400").send(png);
});

export const attendees = validated(
  { params: EventIdParams },
  async (req, res) => {
    const body: ApiSuccess<Paginated<tickets.AttendeeDto>> = {
      data: await tickets.listAttendees(
        req.valid.params.id,
        getAuthUser(req).id,
      ),
    };
    res.json(body);
  },
);
