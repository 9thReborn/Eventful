import request from "supertest";
import { createApp } from "../../src/app";
import { parseTicketCode } from "../../src/lib/qr";
import { EventModel } from "../../src/modules/events/event.model";
import { PaymentModel } from "../../src/modules/payments/payment.model";
import { TicketModel } from "../../src/modules/tickets/ticket.model";
import { registerUser } from "../helpers/auth";
import { useTestDatabase } from "../helpers/db";
import {
  chargeSuccessBody,
  FakeGateway,
  signWebhook,
} from "../helpers/paystack";

useTestDatabase();

// These tests deliberately send bad and duplicate webhooks, which the app logs. Silence those
// expected logs so a passing run stays readable (real failures still show in Jest's report).
beforeAll(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterAll(() => jest.restoreAllMocks());

const gateway = new FakeGateway();
const app = createApp({ paymentGateway: gateway }); // dependency injection: no real Paystack calls
const WEBHOOK_SECRET = process.env.PAYSTACK_WEBHOOK_SECRET as string;

const inDays = (d: number) =>
  new Date(Date.now() + d * 86_400_000).toISOString();

async function createEvent(creatorToken: string, overrides: object = {}) {
  const res = await request(app)
    .post("/api/v1/events")
    .set("Authorization", `Bearer ${creatorToken}`)
    .send({
      title: "Lagos Jazz Night",
      description: "Smooth jazz by the lagoon.",
      category: "concert",
      venue: "Terra Kulture",
      startsAt: inDays(7),
      priceKobo: 250_000,
      capacity: 50,
      ...overrides,
    });
  expect(res.status).toBe(201);
  return res.body.data as { id: string };
}

function checkout(token: string, eventId: string) {
  return request(app)
    .post("/api/v1/payments/checkout")
    .set("Authorization", `Bearer ${token}`)
    .send({ eventId });
}

function sendWebhook(
  body: string,
  signature = signWebhook(body, WEBHOOK_SECRET),
) {
  return request(app)
    .post("/api/v1/payments/webhook")
    .set("Content-Type", "application/json")
    .set("Paystack-Signature", signature)
    .send(body);
}

async function setup(eventOverrides: object = {}) {
  const creator = await registerUser(app, "creator");
  const eventee = await registerUser(app, "eventee");
  const event = await createEvent(creator.token, eventOverrides);
  return { creator, eventee, event };
}

describe("checkout", () => {
  it("free event: issues a ticket immediately, with a valid signed QR code", async () => {
    const { eventee, event } = await setup({ priceKobo: 0 });
    const res = await checkout(eventee.token, event.id);

    expect(res.status).toBe(201);
    expect(res.body.data.kind).toBe("ticket");
    expect(parseTicketCode(res.body.data.ticket.code)).toEqual({
      ok: true,
      ticketId: res.body.data.ticket.id,
    });
    expect((await EventModel.findById(event.id))?.ticketsSold).toBe(1);
  });

  it("paid event: creates a pending payment and returns Paystack's checkout URL", async () => {
    const { eventee, event } = await setup();
    const res = await checkout(eventee.token, event.id);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      kind: "payment",
      amountKobo: 250_000,
    });
    expect(res.body.data.authorizationUrl).toContain("checkout.paystack.test");
    expect(gateway.initialized.at(-1)).toMatchObject({
      amountKobo: 250_000,
      metadata: { app: "eventful" },
    });
    expect(await PaymentModel.countDocuments({ status: "pending" })).toBe(1);
  });

  it("is idempotent: checking out twice reuses the open payment", async () => {
    const { eventee, event } = await setup();
    const first = await checkout(eventee.token, event.id);
    const second = await checkout(eventee.token, event.id);
    expect(second.body.data.reference).toBe(first.body.data.reference);
    expect(await PaymentModel.countDocuments()).toBe(1);
  });

  it("refuses creators, a second ticket, and sold-out events", async () => {
    const { creator, eventee, event } = await setup({
      priceKobo: 0,
      capacity: 1,
    });
    expect((await checkout(creator.token, event.id)).status).toBe(403);
    expect((await checkout(eventee.token, event.id)).status).toBe(201);
    expect((await checkout(eventee.token, event.id)).status).toBe(409); // already has one
    const late = await registerUser(app, "eventee");
    expect((await checkout(late.token, event.id)).status).toBe(409); // sold out
  });
});

describe("POST /api/v1/payments/webhook", () => {
  it("charge.success with a valid signature issues exactly one ticket, even if delivered twice", async () => {
    const { eventee, event } = await setup();
    const { reference } = (await checkout(eventee.token, event.id)).body.data;
    const body = chargeSuccessBody(reference, 250_000);

    expect((await sendWebhook(body)).status).toBe(200);
    expect((await sendWebhook(body)).status).toBe(200); // Paystack retry / duplicate delivery

    expect(await TicketModel.countDocuments({ event: event.id })).toBe(1);
    expect((await EventModel.findById(event.id))?.ticketsSold).toBe(1);
    expect((await PaymentModel.findOne({ reference }))?.status).toBe("success");
  });

  it("rejects bad signatures and replayed (stale) webhooks with 401, issuing nothing", async () => {
    const { eventee, event } = await setup();
    const { reference } = (await checkout(eventee.token, event.id)).body.data;
    const body = chargeSuccessBody(reference, 250_000);

    expect(
      (await sendWebhook(body, signWebhook(body, "whsec_wrong"))).status,
    ).toBe(401);
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
    expect(
      (
        await sendWebhook(
          body,
          signWebhook(body, WEBHOOK_SECRET, tenMinutesAgo),
        )
      ).status,
    ).toBe(401);
    expect(await TicketModel.countDocuments()).toBe(0);
  });

  it("refuses a payment whose amount doesn't match the ticket price", async () => {
    const { eventee, event } = await setup();
    const { reference } = (await checkout(eventee.token, event.id)).body.data;
    await sendWebhook(chargeSuccessBody(reference, 100)); // paid ₦1 instead of ₦2,500

    expect(await TicketModel.countDocuments()).toBe(0);
    expect(await PaymentModel.findOne({ reference })).toMatchObject({
      status: "failed",
      failureReason: "amount_mismatch",
    });
  });

  it("acknowledges (200) and ignores references from other apps on the shared account", async () => {
    const res = await sendWebhook(
      chargeSuccessBody("restaurant_chatbot_ref_123", 5000),
    );
    expect(res.status).toBe(200);
  });

  it("never oversells: two paid checkouts for the last seat give one ticket and one refund flag", async () => {
    const { event } = await setup({ capacity: 1 });
    const a = await registerUser(app, "eventee");
    const b = await registerUser(app, "eventee");
    const refA = (await checkout(a.token, event.id)).body.data.reference;
    const refB = (await checkout(b.token, event.id)).body.data.reference;

    // Both pay; the webhooks arrive at the same moment.
    await Promise.all([
      sendWebhook(chargeSuccessBody(refA, 250_000)),
      sendWebhook(chargeSuccessBody(refB, 250_000)),
    ]);

    expect(await TicketModel.countDocuments({ event: event.id })).toBe(1);
    expect((await EventModel.findById(event.id))?.ticketsSold).toBe(1);
    const flagged = await PaymentModel.find({ needsRefund: true });
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.failureReason).toBe("sold_out");
  });
});

describe("GET /api/v1/payments/verify (Paystack's callback)", () => {
  it("verifies with Paystack and issues the ticket when the webhook hasn't arrived", async () => {
    const { eventee, event } = await setup();
    const { reference } = (await checkout(eventee.token, event.id)).body.data;
    gateway.setTransaction(reference, 250_000);

    const res = await request(app).get(
      `/api/v1/payments/verify?reference=${reference}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("success");
    expect(res.body.data.ticket.eventId).toBe(event.id);
  });

  it("webhook then callback: the callback sees the ticket already issued (no duplicate)", async () => {
    const { eventee, event } = await setup();
    const { reference } = (await checkout(eventee.token, event.id)).body.data;
    gateway.setTransaction(reference, 250_000);
    await sendWebhook(chargeSuccessBody(reference, 250_000));

    const res = await request(app).get(
      `/api/v1/payments/verify?reference=${reference}`,
    );
    expect(res.body.data.status).toBe("success");
    expect(await TicketModel.countDocuments()).toBe(1);
  });

  it("reports a declined payment without issuing anything", async () => {
    const { eventee, event } = await setup();
    const { reference } = (await checkout(eventee.token, event.id)).body.data;
    gateway.setTransaction(reference, 250_000, "failed");

    const res = await request(app).get(
      `/api/v1/payments/verify?reference=${reference}`,
    );
    expect(res.body.data.status).toBe("failed");
    expect((await PaymentModel.findOne({ reference }))?.status).toBe("failed");
  });

  it("still issues the ticket if a payment marked abandoned is completed later", async () => {
    const { eventee, event } = await setup();
    const { reference } = (await checkout(eventee.token, event.id)).body.data;
    gateway.setTransaction(reference, 250_000, "abandoned");
    await request(app).get(`/api/v1/payments/verify?reference=${reference}`); // user closed the page
    expect((await PaymentModel.findOne({ reference }))?.status).toBe(
      "abandoned",
    );

    // ...then came back and paid on the same Paystack page.
    expect(
      (await sendWebhook(chargeSuccessBody(reference, 250_000))).status,
    ).toBe(200);
    expect(await TicketModel.countDocuments({ event: event.id })).toBe(1);
    expect((await PaymentModel.findOne({ reference }))?.status).toBe("success");
  });

  it("404s for a reference we never issued", async () => {
    expect(
      (await request(app).get("/api/v1/payments/verify?reference=nope")).status,
    ).toBe(404);
  });
});

describe("tickets and creator views", () => {
  it("eventee sees their tickets and can download their own QR, but not someone else's", async () => {
    const { eventee, event } = await setup({ priceKobo: 0 });
    const ticketId = (await checkout(eventee.token, event.id)).body.data.ticket
      .id;

    const mine = await request(app)
      .get("/api/v1/tickets/mine")
      .set("Authorization", `Bearer ${eventee.token}`);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].event.title).toBe("Lagos Jazz Night");

    const qr = await request(app)
      .get(`/api/v1/tickets/${ticketId}/qr`)
      .set("Authorization", `Bearer ${eventee.token}`);
    expect(qr.status).toBe(200);
    expect(qr.headers["content-type"]).toBe("image/png");

    const stranger = await registerUser(app, "eventee");
    const denied = await request(app)
      .get(`/api/v1/tickets/${ticketId}/qr`)
      .set("Authorization", `Bearer ${stranger.token}`);
    expect(denied.status).toBe(404);
  });

  it("creator sees attendees and payment details (with totals) for their events only", async () => {
    const { creator, eventee, event } = await setup();
    const { reference } = (await checkout(eventee.token, event.id)).body.data;
    await sendWebhook(chargeSuccessBody(reference, 250_000));

    const attendees = await request(app)
      .get(`/api/v1/events/${event.id}/attendees`)
      .set("Authorization", `Bearer ${creator.token}`);
    // Asserting status and body together: if this fails, Jest prints the error response too.
    expect({ status: attendees.status, body: attendees.body }).toMatchObject({
      status: 200,
    });
    expect(attendees.body.data.items).toHaveLength(1);
    expect(attendees.body.data.items[0]).toMatchObject({
      checkedIn: false,
      pricePaidKobo: 250_000,
    });

    const payments = await request(app)
      .get("/api/v1/payments")
      .set("Authorization", `Bearer ${creator.token}`);
    expect({ status: payments.status, body: payments.body }).toMatchObject({
      status: 200,
    });
    expect(payments.body.data.items[0]).toMatchObject({
      reference,
      status: "success",
      amountKobo: 250_000,
    });
    expect(payments.body.data.summary).toEqual({
      successfulPayments: 1,
      totalCollectedKobo: 250_000,
      needsRefund: 0,
    });

    const otherCreator = await registerUser(app, "creator");
    const forbidden = await request(app)
      .get(`/api/v1/events/${event.id}/attendees`)
      .set("Authorization", `Bearer ${otherCreator.token}`);
    expect(forbidden.status).toBe(403);
    const empty = await request(app)
      .get("/api/v1/payments")
      .set("Authorization", `Bearer ${otherCreator.token}`);
    expect(empty.body.data.items).toHaveLength(0);
  });
});
