import { z } from "zod";
import { getAuthUser } from "../../middleware/auth";
import { validated } from "../../middleware/validate";
import type { ApiSuccess } from "../../types/api";
import { ObjectIdString } from "../events/events.schemas";
import type { ReminderDto } from "./reminder.model";
import * as reminders from "./reminders.service";

const TicketParams = z.object({ id: ObjectIdString });

/**
 * Either an offset OR an exact time: a union of two object schemas. Zod tries each in turn, and
 * the parsed type is `{ offsetMinutes: number } | { remindAt: Date }`, which the service narrows
 * with `"remindAt" in input`. `.strict()` rejects a body that sends both.
 */
export const AddReminderBody = z.union([
  z
    .object({
      offsetMinutes: z
        .number()
        .int()
        .min(5)
        .max(60 * 24 * 60),
    })
    .strict(),
  z
    .object({
      remindAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
    })
    .strict(),
]);

export const list = validated({ params: TicketParams }, async (req, res) => {
  const body: ApiSuccess<reminders.ReminderList> = {
    data: await reminders.listForTicket(
      req.valid.params.id,
      getAuthUser(req).id,
    ),
  };
  res.json(body);
});

export const add = validated(
  { params: TicketParams, body: AddReminderBody },
  async (req, res) => {
    const body: ApiSuccess<ReminderDto> = {
      data: await reminders.addPersonalReminder(
        req.valid.params.id,
        getAuthUser(req).id,
        req.valid.body,
      ),
    };
    res.status(201).json(body);
  },
);

export const remove = validated(
  { params: z.object({ id: ObjectIdString, reminderId: ObjectIdString }) },
  async (req, res) => {
    await reminders.deletePersonalReminder(
      req.valid.params.id,
      req.valid.params.reminderId,
      getAuthUser(req).id,
    );
    res.status(204).end();
  },
);

export const ReminderSettingsBody = z.object({
  muteCreatorReminders: z.boolean(),
});

export const settings = validated(
  { params: TicketParams, body: ReminderSettingsBody },
  async (req, res) => {
    const body: ApiSuccess<reminders.ReminderList> = {
      data: await reminders.setCreatorRemindersMuted(
        req.valid.params.id,
        getAuthUser(req).id,
        req.valid.body.muteCreatorReminders,
      ),
    };
    res.json(body);
  },
);
