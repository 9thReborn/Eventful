import type { Response } from "express";
import { getAuthUser } from "../../middleware/auth";
import { validated } from "../../middleware/validate";
import type { ApiSuccess, Paginated } from "../../types/api";
import { z } from "zod";
import { EventIdParams, ObjectIdString } from "../events/events.schemas";
import * as tickets from "./tickets.service";

export const TicketIdParams = z.object({ id: ObjectIdString });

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

/** Body: the scanned text (bare code or the full check-in URL), plus an optional event lock. */
export const CheckInBody = z.object({
  code: z.string().trim().min(1).max(2000),
  eventId: ObjectIdString.optional(),
});

/** Every CheckInResult -> HTTP. The `never` default makes a forgotten case a compile error. */
function sendCheckIn(res: Response, result: tickets.CheckInResult): void {
  switch (result.kind) {
    case "checked_in":
      res.json({ data: { status: "checked_in", ticket: result.ticket } });
      return;
    case "already_checked_in":
      res.status(409).json({
        error: {
          code: "ALREADY_CHECKED_IN",
          message: "This ticket has already been used",
          details: result.ticket,
        },
      });
      return;
    case "wrong_event":
      res.status(409).json({
        error: {
          code: "WRONG_EVENT",
          message: "This ticket is for a different event",
          details: result.ticket,
        },
      });
      return;
    case "not_your_event":
      res
        .status(403)
        .json({
          error: {
            code: "FORBIDDEN",
            message: "You can only check in tickets for your own events",
          },
        });
      return;
    case "invalid_code":
      res
        .status(400)
        .json({
          error: {
            code: "INVALID_TICKET",
            message: "This is not a valid Eventful ticket",
          },
        });
      return;
    case "not_found":
      res
        .status(404)
        .json({ error: { code: "NOT_FOUND", message: "Ticket not found" } });
      return;
    default: {
      const unreachable: never = result;
      throw new Error(
        `Unhandled check-in result: ${JSON.stringify(unreachable)}`,
      );
    }
  }
}

export const checkIn = validated({ body: CheckInBody }, async (req, res) => {
  const result = await tickets.checkIn({
    input: req.valid.body.code,
    creatorId: getAuthUser(req).id,
    eventId: req.valid.body.eventId,
  });
  sendCheckIn(res, result);
});
