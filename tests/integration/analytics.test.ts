import request from "supertest";
import { createApp } from "../../src/app";
import { createTicketCode } from "../../src/lib/qr";
import { registerUser } from "../helpers/auth";
import { useTestDatabase } from "../helpers/db";
import {
  chargeSuccessBody,
  FakeGateway,
  signWebhook,
} from "../helpers/paystack";

useTestDatabase();
const app = createApp({ paymentGateway: new FakeGateway() });
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const inDays = (d: number) =>
  new Date(Date.now() + d * 86_400_000).toISOString();

beforeAll(() => jest.spyOn(console, "log").mockImplementation(() => {})); // webhook logs
afterAll(() => jest.restoreAllMocks());

async function createEvent(
  token: string,
  title: string,
  priceKobo: number,
  capacity = 50,
) {
  const res = await request(app)
    .post("/api/v1/events")
    .set(auth(token))
    .send({
      title,
      description: "An evening to remember.",
      category: "concert",
      venue: "Eko Hotel",
      startsAt: inDays(5),
      priceKobo,
      capacity,
    });
  return res.body.data.id as string;
}

/** An eventee gets a ticket: free events directly, paid ones through checkout + a signed webhook. */
async function buy(
  eventeeToken: string,
  eventId: string,
  priceKobo: number,
): Promise<string> {
  const checkout = await request(app)
    .post("/api/v1/payments/checkout")
    .set(auth(eventeeToken))
    .send({ eventId });
  if (checkout.body.data.kind === "ticket") return checkout.body.data.ticket.id;
  const body = chargeSuccessBody(checkout.body.data.reference, priceKobo);
  await request(app)
    .post("/api/v1/payments/webhook")
    .set("Content-Type", "application/json")
    .set(
      "Paystack-Signature",
      signWebhook(body, process.env.PAYSTACK_WEBHOOK_SECRET as string),
    )
    .send(body);
  const mine = await request(app)
    .get("/api/v1/tickets/mine")
    .set(auth(eventeeToken));
  return mine.body.data.find((t: { eventId: string }) => t.eventId === eventId)
    .id;
}

const checkIn = (creatorToken: string, ticketId: string) =>
  request(app)
    .post("/api/v1/tickets/check-in")
    .set(auth(creatorToken))
    .send({ code: createTicketCode(ticketId) });

/**
 * Scenario: "Jazz" (₦2,500) sells to Ada, Bola and Chidi; Ada and Bola are checked in.
 * "Poetry" (free) gets one ticket, from Ada. "Empty" sells nothing.
 * So: 4 tickets, 2 attendees, 3 unique eventees (Ada counts once), ₦7,500 revenue.
 */
async function scenario() {
  const creator = await registerUser(app, "creator");
  const [ada, bola, chidi] = await Promise.all([
    registerUser(app, "eventee"),
    registerUser(app, "eventee"),
    registerUser(app, "eventee"),
  ]);
  const jazz = await createEvent(creator.token, "Jazz", 250_000);
  const poetry = await createEvent(creator.token, "Poetry", 0);
  const empty = await createEvent(creator.token, "Empty", 100_000, 10);

  const adaJazz = await buy(ada!.token, jazz, 250_000);
  const bolaJazz = await buy(bola!.token, jazz, 250_000);
  await buy(chidi!.token, jazz, 250_000);
  await buy(ada!.token, poetry, 0);
  await checkIn(creator.token, adaJazz);
  await checkIn(creator.token, bolaJazz);
  return { creator, jazz, poetry, empty };
}

describe("GET /api/v1/analytics/overview", () => {
  it("totals tickets, attendees, unique eventees and revenue across all events", async () => {
    const { creator } = await scenario();
    const res = await request(app)
      .get("/api/v1/analytics/overview")
      .set(auth(creator.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      events: { total: 3, upcoming: 3 },
      ticketsSold: 4,
      attendees: 2,
      uniqueEventees: 3,
      checkInRate: 50,
      revenueKobo: 750_000,
    });
  });

  it("is all zeros for a creator with no events, and is creator-only", async () => {
    const fresh = await registerUser(app, "creator");
    const res = await request(app)
      .get("/api/v1/analytics/overview")
      .set(auth(fresh.token));
    expect(res.body.data).toMatchObject({
      ticketsSold: 0,
      attendees: 0,
      uniqueEventees: 0,
      revenueKobo: 0,
      checkInRate: 0,
    });

    const eventee = await registerUser(app, "eventee");
    expect(
      (
        await request(app)
          .get("/api/v1/analytics/overview")
          .set(auth(eventee.token))
      ).status,
    ).toBe(403);
  });

  it("updates straight away after a check-in, despite the cache", async () => {
    const creator = await registerUser(app, "creator");
    const eventee = await registerUser(app, "eventee");
    const eventId = await createEvent(creator.token, "Live", 0);
    const ticketId = await buy(eventee.token, eventId, 0);

    const before = await request(app)
      .get("/api/v1/analytics/overview")
      .set(auth(creator.token)); // now cached
    expect(before.body.data.attendees).toBe(0);
    await checkIn(creator.token, ticketId);
    const after = await request(app)
      .get("/api/v1/analytics/overview")
      .set(auth(creator.token));
    expect(after.body.data.attendees).toBe(1); // the check-in bumped this creator's analytics version
  });
});

describe("GET /api/v1/analytics/events", () => {
  it("gives one row per event, including events with no sales", async () => {
    const { creator } = await scenario();
    const res = await request(app)
      .get("/api/v1/analytics/events")
      .set(auth(creator.token));
    const byTitle = Object.fromEntries(
      res.body.data.map((e: { title: string }) => [e.title, e]),
    );

    expect(byTitle.Jazz).toMatchObject({
      ticketsSold: 3,
      attendees: 2,
      checkInRate: 66.7,
      revenueKobo: 750_000,
      seatsLeft: 47,
    });
    expect(byTitle.Poetry).toMatchObject({
      ticketsSold: 1,
      attendees: 0,
      checkInRate: 0,
      revenueKobo: 0,
    });
    expect(byTitle.Empty).toMatchObject({
      ticketsSold: 0,
      attendees: 0,
      revenueKobo: 0,
      seatsLeft: 10,
    });
  });
});

describe("GET /api/v1/analytics/events/:id", () => {
  it("adds daily sales and hourly check-ins for one event", async () => {
    const { creator, jazz } = await scenario();
    const res = await request(app)
      .get(`/api/v1/analytics/events/${jazz}?tz=Africa/Lagos`)
      .set(auth(creator.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      title: "Jazz",
      ticketsSold: 3,
      attendees: 2,
    });
    // Everything in this test happened "today", so one day and one hour bucket hold it all.
    expect(res.body.data.salesByDay).toEqual([
      {
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        tickets: 3,
        revenueKobo: 750_000,
      },
    ]);
    expect(res.body.data.checkInsByHour).toEqual([
      { hour: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:00$/), count: 2 },
    ]);
  });

  it("refuses other creators (403) and bad timezones (400)", async () => {
    const { creator, jazz } = await scenario();
    const other = await registerUser(app, "creator");
    expect(
      (
        await request(app)
          .get(`/api/v1/analytics/events/${jazz}`)
          .set(auth(other.token))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/v1/analytics/events/${jazz}?tz=Mars/Base`)
          .set(auth(creator.token))
      ).status,
    ).toBe(400);
  });
});
