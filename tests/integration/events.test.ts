import request from "supertest";
import { createApp } from "../../src/app";
import { EventModel } from "../../src/modules/events/event.model";
import { registerUser } from "../helpers/auth";
import { useTestDatabase } from "../helpers/db";

useTestDatabase();
const app = createApp();

const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();

const validEvent = () => ({
  title: "Afrobeats Night: Lagos",
  description: "A night of live afrobeats at the beach.",
  // `as const`: without it TS widens "concert" to `string`, and Mongoose's types (correctly)
  // refuse a plain string where only the six category literals are allowed.
  category: "concert" as const,
  venue: "Eko Atlantic, Lagos",
  startsAt: inDays(10),
  priceKobo: 500_000, // ₦5,000
  capacity: 200,
  reminderOffsetsMinutes: [1440, 10080, 1440], // duplicate on purpose
});

async function createEvent(token: string, overrides: object = {}) {
  const res = await request(app)
    .post("/api/v1/events")
    .set("Authorization", `Bearer ${token}`)
    .send({ ...validEvent(), ...overrides });
  expect(res.status).toBe(201);
  return res.body.data as { id: string; slug: string; title: string };
}

describe("POST /api/v1/events", () => {
  it("lets a creator create an event, with derived fields filled in", async () => {
    const creator = await registerUser(app, "creator");
    const res = await request(app)
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${creator.token}`)
      .send(validEvent());

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      creatorId: creator.id,
      seatsLeft: 200,
      isSoldOut: false,
      currency: "NGN",
      reminderOffsetsMinutes: [10080, 1440], // deduplicated and sorted
    });
    expect(res.body.data.slug).toMatch(/^afrobeats-night-lagos-[0-9a-f]{6}$/);
  });

  it("rejects eventees (403) and anonymous users (401)", async () => {
    const eventee = await registerUser(app, "eventee");
    const asEventee = await request(app)
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${eventee.token}`)
      .send(validEvent());
    expect(asEventee.status).toBe(403);
    expect(
      (await request(app).post("/api/v1/events").send(validEvent())).status,
    ).toBe(401);
  });

  it("validates dates and money", async () => {
    const creator = await registerUser(app, "creator");
    const res = await request(app)
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${creator.token}`)
      .send({ ...validEvent(), startsAt: inDays(-1), priceKobo: 50.5 });
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(["priceKobo"]));

    const endsBeforeStart = await request(app)
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${creator.token}`)
      .send({ ...validEvent(), endsAt: inDays(5) });
    expect(endsBeforeStart.status).toBe(400);
    expect(endsBeforeStart.body.error.details[0].path).toBe("endsAt");
  });
});

describe("GET /api/v1/events (public listing)", () => {
  it("lists only upcoming events, soonest first, with pagination", async () => {
    const creator = await registerUser(app, "creator");
    await createEvent(creator.token, {
      title: "Later show",
      startsAt: inDays(20),
    });
    await createEvent(creator.token, {
      title: "Sooner show",
      startsAt: inDays(2),
    });
    // A past event, inserted directly (the API wouldn't allow creating one).
    await EventModel.create({
      ...validEvent(),
      title: "Old show",
      startsAt: new Date(Date.now() - 86_400_000),
      creator: creator.id,
      slug: "old-show",
    });

    const res = await request(app).get("/api/v1/events?limit=1");
    expect(res.status).toBe(200);
    expect(res.body.data.items.map((e: { title: string }) => e.title)).toEqual([
      "Sooner show",
    ]);
    expect(res.body.data.meta).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
    });
  });

  it("filters by category", async () => {
    const creator = await registerUser(app, "creator");
    await createEvent(creator.token, { category: "sports", title: "Derby" });
    await createEvent(creator.token, { category: "concert" });
    const res = await request(app).get("/api/v1/events?category=sports");
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].title).toBe("Derby");
  });
});

describe("GET /api/v1/events/:idOrSlug", () => {
  it("finds an event by id and by slug", async () => {
    const creator = await registerUser(app, "creator");
    const event = await createEvent(creator.token);
    expect(
      (await request(app).get(`/api/v1/events/${event.id}`)).body.data.id,
    ).toBe(event.id);
    expect(
      (await request(app).get(`/api/v1/events/${event.slug}`)).body.data.id,
    ).toBe(event.id);
  });

  it("returns 404 for unknown ids and slugs", async () => {
    expect(
      (await request(app).get("/api/v1/events/64b7f0f0f0f0f0f0f0f0f0f0"))
        .status,
    ).toBe(404);
    expect(
      (await request(app).get("/api/v1/events/no-such-event")).status,
    ).toBe(404);
  });
});

describe("caching", () => {
  it("serves listings and details from the cache, and invalidates them on update", async () => {
    const creator = await registerUser(app, "creator");
    const event = await createEvent(creator.token, { title: "Original title" });

    // Prime both caches.
    await request(app).get("/api/v1/events");
    await request(app).get(`/api/v1/events/${event.id}`);

    // Change the DB directly, behind the API's back. If responses still show the old title,
    // they're coming from the cache, not MongoDB.
    await EventModel.updateOne({ _id: event.id }, { title: "Sneaky DB edit" });
    expect(
      (await request(app).get("/api/v1/events")).body.data.items[0].title,
    ).toBe("Original title");
    expect(
      (await request(app).get(`/api/v1/events/${event.id}`)).body.data.title,
    ).toBe("Original title");

    // An update through the API must invalidate both caches.
    await request(app)
      .patch(`/api/v1/events/${event.id}`)
      .set("Authorization", `Bearer ${creator.token}`)
      .send({ title: "Updated title" });
    expect(
      (await request(app).get("/api/v1/events")).body.data.items[0].title,
    ).toBe("Updated title");
    expect(
      (await request(app).get(`/api/v1/events/${event.id}`)).body.data.title,
    ).toBe("Updated title");
  });

  it("shows a newly created event in a listing that was already cached", async () => {
    const creator = await registerUser(app, "creator");
    await createEvent(creator.token, { title: "First" });
    expect(
      (await request(app).get("/api/v1/events")).body.data.items,
    ).toHaveLength(1); // cached now
    await createEvent(creator.token, { title: "Second" });
    expect(
      (await request(app).get("/api/v1/events")).body.data.items,
    ).toHaveLength(2);
  });
});

describe("PATCH and DELETE /api/v1/events/:id", () => {
  it("only lets the owner update", async () => {
    const owner = await registerUser(app, "creator");
    const other = await registerUser(app, "creator");
    const event = await createEvent(owner.token);
    const res = await request(app)
      .patch(`/api/v1/events/${event.id}`)
      .set("Authorization", `Bearer ${other.token}`)
      .send({ title: "Hijacked" });
    expect(res.status).toBe(403);
  });

  it("refuses to drop capacity below tickets already sold", async () => {
    const owner = await registerUser(app, "creator");
    const event = await createEvent(owner.token);
    await EventModel.updateOne({ _id: event.id }, { ticketsSold: 50 });
    const res = await request(app)
      .patch(`/api/v1/events/${event.id}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ capacity: 10 });
    expect(res.status).toBe(409);
  });

  it("rejects a malformed id with 400, not a 500", async () => {
    const owner = await registerUser(app, "creator");
    const res = await request(app)
      .patch("/api/v1/events/not-an-id")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ title: "x y z" });
    expect(res.status).toBe(400);
  });

  it("deletes an event with no sales, but not one with sales", async () => {
    const owner = await registerUser(app, "creator");
    const unsold = await createEvent(owner.token);
    const sold = await createEvent(owner.token);
    await EventModel.updateOne({ _id: sold.id }, { ticketsSold: 1 });

    const del = await request(app)
      .delete(`/api/v1/events/${unsold.id}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(del.status).toBe(204);
    expect((await request(app).get(`/api/v1/events/${unsold.id}`)).status).toBe(
      404,
    );

    const blocked = await request(app)
      .delete(`/api/v1/events/${sold.id}`)
      .set("Authorization", `Bearer ${owner.token}`);
    expect(blocked.status).toBe(409);
  });
});

describe("GET /api/v1/events/mine", () => {
  it("returns only the creator's own events", async () => {
    const me = await registerUser(app, "creator");
    const someoneElse = await registerUser(app, "creator");
    await createEvent(me.token, { title: "Mine" });
    await createEvent(someoneElse.token, { title: "Theirs" });

    const res = await request(app)
      .get("/api/v1/events/mine")
      .set("Authorization", `Bearer ${me.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.items.map((e: { title: string }) => e.title)).toEqual([
      "Mine",
    ]);
  });
});
