import request from "supertest";
import { createApp } from "../../src/app";
import type { Mailer } from "../../src/lib/mailer";
import { noRealtime } from "../../src/lib/realtime";
import { NotificationModel } from "../../src/modules/notifications/notification.model";
import { Notifier } from "../../src/modules/notifications/notifier";
import { ReminderModel } from "../../src/modules/reminders/reminder.model";
import { processDueReminders } from "../../src/modules/reminders/reminders.service";
import { registerUser } from "../helpers/auth";
import { useTestDatabase } from "../helpers/db";

useTestDatabase();
const app = createApp();

const DAY = 24 * 60; // minutes
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** A creator's free event (starting in `startsInDays`, default offsets 1 week + 1 day) and an eventee holding a ticket. */
async function setup(startsInDays = 10, offsets = [7 * DAY, DAY]) {
  const creator = await registerUser(app, "creator");
  const eventee = await registerUser(app, "eventee");
  const event = await request(app)
    .post("/api/v1/events")
    .set(auth(creator.token))
    .send({
      title: "Afro Jazz",
      description: "Live afro jazz under the stars.",
      category: "concert",
      venue: "Muri Okunola Park",
      startsAt: inDays(startsInDays).toISOString(),
      priceKobo: 0,
      capacity: 20,
      reminderOffsetsMinutes: offsets,
    });
  const eventId = event.body.data.id as string;
  const ticket = await request(app)
    .post("/api/v1/payments/checkout")
    .set(auth(eventee.token))
    .send({ eventId });
  return {
    creator,
    eventee,
    eventId,
    ticketId: ticket.body.data.ticket.id as string,
  };
}

const listReminders = async (token: string, ticketId: string) =>
  (
    await request(app)
      .get(`/api/v1/tickets/${ticketId}/reminders`)
      .set(auth(token))
  ).body.data as {
    muteCreatorReminders: boolean;
    items: {
      id: string;
      source: string;
      offsetMinutes: number;
      sendAt: string;
      status: string;
    }[];
  };

describe("creator default reminders", () => {
  it("are scheduled for each ticket holder when they get a ticket", async () => {
    const { eventee, ticketId } = await setup();
    const list = await listReminders(eventee.token, ticketId);
    expect(list.items.map((r) => [r.source, r.offsetMinutes])).toEqual([
      ["creator", 7 * DAY],
      ["creator", DAY],
    ]);
  });

  it("skip offsets that have already passed (no instant '1 week to go' for a 3-days-away event)", async () => {
    const { eventee, ticketId } = await setup(3);
    const list = await listReminders(eventee.token, ticketId);
    expect(list.items.map((r) => r.offsetMinutes)).toEqual([DAY]);
  });

  it("move with the event when the creator reschedules it", async () => {
    const { creator, eventee, eventId, ticketId } = await setup(10);
    const newStart = inDays(20);
    await request(app)
      .patch(`/api/v1/events/${eventId}`)
      .set(auth(creator.token))
      .send({ startsAt: newStart.toISOString() });

    const list = await listReminders(eventee.token, ticketId);
    const oneDay = list.items.find((r) => r.offsetMinutes === DAY)!;
    expect(new Date(oneDay.sendAt).getTime()).toBe(
      newStart.getTime() - DAY * 60_000,
    );
  });

  it("are rebuilt when the creator changes the default offsets", async () => {
    const { creator, eventee, eventId, ticketId } = await setup();
    await request(app)
      .patch(`/api/v1/events/${eventId}`)
      .set(auth(creator.token))
      .send({ reminderOffsetsMinutes: [2 * DAY, 60] });
    const list = await listReminders(eventee.token, ticketId);
    expect(list.items.map((r) => r.offsetMinutes)).toEqual([2 * DAY, 60]);
  });

  it("can be muted by the eventee (only for themselves) and unmuted again", async () => {
    const { eventee, ticketId } = await setup();
    const muted = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/reminders/settings`)
      .set(auth(eventee.token))
      .send({ muteCreatorReminders: true });
    expect(muted.body.data).toMatchObject({
      muteCreatorReminders: true,
      items: [],
    });

    const unmuted = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/reminders/settings`)
      .set(auth(eventee.token))
      .send({ muteCreatorReminders: false });
    expect(unmuted.body.data.items).toHaveLength(2);
  });
});

describe("eventee's own reminders", () => {
  it("can be added as an offset or an exact time, and deleted", async () => {
    const { eventee, ticketId } = await setup();
    const byOffset = await request(app)
      .post(`/api/v1/tickets/${ticketId}/reminders`)
      .set(auth(eventee.token))
      .send({ offsetMinutes: 120 });
    expect(byOffset.status).toBe(201);
    expect(byOffset.body.data).toMatchObject({
      source: "eventee",
      offsetMinutes: 120,
    });

    // An exact time 3 days before the event becomes a 3-day offset, so it also moves with the event.
    const remindAt = new Date(inDays(10).getTime() - 3 * 86_400_000);
    const byTime = await request(app)
      .post(`/api/v1/tickets/${ticketId}/reminders`)
      .set(auth(eventee.token))
      .send({ remindAt: remindAt.toISOString() });
    expect(byTime.status).toBe(201);
    expect(
      Math.abs(byTime.body.data.offsetMinutes - 3 * DAY),
    ).toBeLessThanOrEqual(1);

    const del = await request(app)
      .delete(`/api/v1/tickets/${ticketId}/reminders/${byOffset.body.data.id}`)
      .set(auth(eventee.token));
    expect(del.status).toBe(204);
  });

  it("rejects times in the past or after the start, duplicates, and creator reminders being deleted", async () => {
    const { eventee, ticketId } = await setup();
    const post = (body: object) =>
      request(app)
        .post(`/api/v1/tickets/${ticketId}/reminders`)
        .set(auth(eventee.token))
        .send(body);

    expect((await post({ remindAt: inDays(-1).toISOString() })).status).toBe(
      400,
    ); // passed
    expect((await post({ remindAt: inDays(11).toISOString() })).status).toBe(
      400,
    ); // after the event starts
    expect(
      (await post({ offsetMinutes: 120, remindAt: inDays(5).toISOString() }))
        .status,
    ).toBe(400); // both at once
    expect((await post({ offsetMinutes: 120 })).status).toBe(201);
    expect((await post({ offsetMinutes: 120 })).status).toBe(409); // duplicate

    const creatorReminder = (
      await listReminders(eventee.token, ticketId)
    ).items.find((r) => r.source === "creator")!;
    const del = await request(app)
      .delete(`/api/v1/tickets/${ticketId}/reminders/${creatorReminder.id}`)
      .set(auth(eventee.token));
    expect(del.status).toBe(404); // mute them instead
  });

  it("are private: another eventee gets 404 for someone else's ticket", async () => {
    const { ticketId } = await setup();
    const stranger = await registerUser(app, "eventee");
    expect(
      (
        await request(app)
          .get(`/api/v1/tickets/${ticketId}/reminders`)
          .set(auth(stranger.token))
      ).status,
    ).toBe(404);
  });
});

describe("the reminder worker (processDueReminders)", () => {
  const fakeNotifier = () => ({ notify: jest.fn(async () => {}) });

  it("sends due reminders once, and only when they're due", async () => {
    const { ticketId } = await setup(10);
    const notifier = fakeNotifier();

    const tooEarly = await processDueReminders(notifier, new Date());
    expect(tooEarly.sent).toBe(0);

    // Jump to just after the 1-week reminder is due (3 days from now).
    const due = inDays(3.01);
    expect(await processDueReminders(notifier, due)).toMatchObject({ sent: 1 });
    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify.mock.calls[0]).toEqual([
      expect.objectContaining({
        type: "event_reminder",
        title: expect.stringMatching(/^Reminder: Afro Jazz in 7 days$/),
      }),
    ]);

    expect(await processDueReminders(notifier, due)).toMatchObject({ sent: 0 }); // never twice
    expect(
      await ReminderModel.countDocuments({ ticket: ticketId, status: "sent" }),
    ).toBe(1);
  });

  it("two workers running at once never send the same reminder twice", async () => {
    await setup(10);
    const notifier = fakeNotifier();
    const late = inDays(9.5); // both creator reminders are due now
    const [a, b] = await Promise.all([
      processDueReminders(notifier, late),
      processDueReminders(notifier, late),
    ]);
    expect(a.sent + b.sent).toBe(2);
    expect(notifier.notify).toHaveBeenCalledTimes(2);
  });

  it("cancels reminders for an event that has already started", async () => {
    await setup(10);
    const summary = await processDueReminders(fakeNotifier(), inDays(11));
    expect(summary).toMatchObject({ sent: 0, cancelled: 2 });
  });

  it("retries a failed send with backoff, then gives up after 3 attempts", async () => {
    await setup(10, [DAY]);
    const broken = {
      notify: jest.fn(async () => {
        throw new Error("db hiccup");
      }),
    };
    let t = inDays(9.01);

    expect(await processDueReminders(broken, t)).toMatchObject({ retried: 1 });
    t = new Date(t.getTime() + 6 * 60_000); // after the 5-minute backoff
    expect(await processDueReminders(broken, t)).toMatchObject({ retried: 1 });
    t = new Date(t.getTime() + 11 * 60_000); // after the 10-minute backoff
    expect(await processDueReminders(broken, t)).toMatchObject({ failed: 1 });
    expect(await ReminderModel.findOne()).toMatchObject({
      status: "failed",
      attempts: 3,
      lastError: "db hiccup",
    });
  });

  it("with the real Notifier: stores an inbox notification and emails the user", async () => {
    const { eventee } = await setup(10, [DAY]);
    const sent: { to: string; subject: string }[] = [];
    const mailer: Mailer = {
      send: async (m) => {
        sent.push(m);
        return { provider: "console" };
      },
    };

    await processDueReminders(new Notifier(mailer, noRealtime), inDays(9.01));

    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toMatch(/^Reminder: Afro Jazz in 24 hours$/);
    const inbox = await request(app)
      .get("/api/v1/notifications")
      .set(auth(eventee.token));
    expect(inbox.body.data).toHaveLength(1);
    expect(inbox.body.data[0]).toMatchObject({
      type: "event_reminder",
      read: false,
    });

    const read = await request(app)
      .patch(`/api/v1/notifications/${inbox.body.data[0].id}/read`)
      .set(auth(eventee.token));
    expect(read.body.data.read).toBe(true);
    expect(
      await NotificationModel.countDocuments({ readAt: { $ne: null } }),
    ).toBe(1);
  });
});
