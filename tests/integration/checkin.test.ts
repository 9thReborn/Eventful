import request from "supertest";
import { createApp } from "../../src/app";
import { createTicketCode, ticketCheckinUrl } from "../../src/lib/qr";
import { registerUser } from "../helpers/auth";
import { useTestDatabase } from "../helpers/db";

useTestDatabase();
const app = createApp();

const inDays = (d: number) =>
  new Date(Date.now() + d * 86_400_000).toISOString();

async function freeEvent(creatorToken: string, title = "Poetry Evening") {
  const res = await request(app)
    .post("/api/v1/events")
    .set("Authorization", `Bearer ${creatorToken}`)
    .send({
      title,
      description: "Spoken word by candlelight.",
      category: "cultural",
      venue: "Freedom Park",
      startsAt: inDays(3),
      priceKobo: 0,
      capacity: 30,
    });
  return res.body.data.id as string;
}

/** A creator, an eventee holding a ticket for the creator's free event, and that ticket's code. */
async function setup() {
  const creator = await registerUser(app, "creator");
  const eventee = await registerUser(app, "eventee");
  const eventId = await freeEvent(creator.token);
  const checkout = await request(app)
    .post("/api/v1/payments/checkout")
    .set("Authorization", `Bearer ${eventee.token}`)
    .send({ eventId });
  const ticketId = checkout.body.data.ticket.id as string;
  return {
    creator,
    eventee,
    eventId,
    ticketId,
    code: createTicketCode(ticketId),
  };
}

const scan = (token: string, code: string, eventId?: string) =>
  request(app)
    .post("/api/v1/tickets/check-in")
    .set("Authorization", `Bearer ${token}`)
    .send({ code, eventId });

describe("POST /api/v1/tickets/check-in", () => {
  it("admits a valid ticket once, then refuses it as already used", async () => {
    const { creator, code } = await setup();

    const first = await scan(creator.token, code);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({
      status: "checked_in",
      ticket: { eventTitle: "Poetry Evening" },
    });
    expect(first.body.data.ticket.attendeeName).toMatch(/^eventee/);

    const second = await scan(creator.token, code);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("ALREADY_CHECKED_IN");
    expect(second.body.error.details.scannedAt).toBe(
      first.body.data.ticket.scannedAt,
    );
  });

  it("accepts the full URL a phone camera opens, not just the bare code", async () => {
    const { creator, code } = await setup();
    expect((await scan(creator.token, ticketCheckinUrl(code))).status).toBe(
      200,
    );
  });

  it("lets only one of two simultaneous scans succeed", async () => {
    const { creator, code } = await setup();
    const [a, b] = await Promise.all([
      scan(creator.token, code),
      scan(creator.token, code),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it("rejects forged codes (400) and doesn't let other creators or eventees check in (403)", async () => {
    const { creator, eventee, ticketId, code } = await setup();
    const forged = code.slice(0, -4) + "AAAA";
    expect((await scan(creator.token, forged)).status).toBe(400);
    expect(
      (await scan(creator.token, `EVT1.${ticketId}.not-a-signature`)).status,
    ).toBe(400);

    const otherCreator = await registerUser(app, "creator");
    const res = await scan(otherCreator.token, code);
    expect(res.status).toBe(403);
    expect(res.body.error.details).toBeUndefined(); // learns nothing about the ticket

    expect((await scan(eventee.token, code)).status).toBe(403); // role check
  });

  it("with an event lock, refuses a valid ticket for a different event (even the creator's own)", async () => {
    const { creator, code } = await setup();
    const otherEventId = await freeEvent(creator.token, "Another Show");
    const res = await scan(creator.token, code, otherEventId);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: "WRONG_EVENT",
      details: { eventTitle: "Poetry Evening" },
    });
  });

  it("shows up in the creator's attendee list as checked in", async () => {
    const { creator, eventId, code } = await setup();
    await scan(creator.token, code);
    const res = await request(app)
      .get(`/api/v1/events/${eventId}/attendees`)
      .set("Authorization", `Bearer ${creator.token}`);
    expect(res.body.data.items[0]).toMatchObject({
      checkedIn: true,
      scannedAt: expect.any(String),
    });
  });
});

describe("check-in page", () => {
  it("serves the page that ticket QR codes link to, and its script", async () => {
    const page = await request(app).get("/checkin?code=anything");
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toMatch(/text\/html/);
    expect(page.text).toContain('<script src="/checkin.js"></script>');

    const script = await request(app).get("/checkin.js");
    expect(script.status).toBe(200);
    expect(script.headers["content-type"]).toMatch(/javascript/);
  });
});
