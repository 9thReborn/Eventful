import request from "supertest";
import { createApp } from "../../src/app";
import { registerUser } from "../helpers/auth";
import { useTestDatabase } from "../helpers/db";

useTestDatabase();
const app = createApp();
const inDays = (d: number) =>
  new Date(Date.now() + d * 86_400_000).toISOString();

/**
 * Collapses runs of whitespace to one space. HTML whitespace between attributes and tags doesn't
 * change what browsers or link-preview crawlers see, so tests shouldn't depend on it (e.g. if
 * a formatter re-wraps the template).
 */
const squash = (text: string) => text.replace(/\s+/g, " ");

async function createEvent(overrides: object = {}) {
  const creator = await registerUser(app, "creator");
  const res = await request(app)
    .post("/api/v1/events")
    .set("Authorization", `Bearer ${creator.token}`)
    .send({
      title: "Lagos Jazz Night",
      description: "Smooth jazz by the lagoon.",
      category: "concert",
      venue: "Terra Kulture",
      startsAt: inDays(7),
      priceKobo: 250_000,
      capacity: 80,
      coverImageUrl: "https://images.example.com/jazz.jpg",
      ...overrides,
    });
  expect(res.status).toBe(201);
  return res.body.data as { id: string; slug: string; shareUrl: string };
}

describe("share page GET /e/:slug", () => {
  it("renders the event with Open Graph tags for link previews", async () => {
    const event = await createEvent();
    expect(event.shareUrl).toBe(`http://localhost:4000/e/${event.slug}`);

    const res = await request(app).get(`/e/${event.slug}`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    const page = squash(res.text);
    expect(page).toContain(
      '<meta property="og:title" content="Lagos Jazz Night" />',
    );
    expect(page).toContain(
      `<meta property="og:url" content="${event.shareUrl}" />`,
    );
    expect(page).toContain(
      '<meta property="og:image" content="https://images.example.com/jazz.jpg" />',
    );
    expect(page).toContain(
      '<meta name="twitter:card" content="summary_large_image" />',
    );
    expect(page).toMatch(/2,500/); // price in naira
    expect(page).toContain('<script src="/share.js"></script>');
  });

  it("escapes a malicious title everywhere (no XSS)", async () => {
    const event = await createEvent({
      title: `Party"><script>alert(1)</script>`,
      coverImageUrl: null,
    });
    const res = await request(app).get(`/e/${event.slug}`);
    expect(res.text).not.toContain("<script>alert(1)</script>");
    expect(res.text).toContain(
      "Party&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;",
    );
    expect(res.text).not.toContain("og:image"); // no cover image, no image tag
  });

  it("rejects non-http cover image URLs at creation", async () => {
    const creator = await registerUser(app, "creator");
    const res = await request(app)
      .post("/api/v1/events")
      .set("Authorization", `Bearer ${creator.token}`)
      .send({
        title: "Bad image",
        description: "Trying a javascript: URL.",
        category: "other",
        venue: "Nowhere",
        startsAt: inDays(7),
        priceKobo: 0,
        capacity: 5,
        coverImageUrl: "javascript:alert(1)",
      });
    expect(res.status).toBe(400);
  });

  it("returns a 404 page for an unknown slug", async () => {
    const res = await request(app).get("/e/no-such-event");
    expect(res.status).toBe(404);
    expect(res.text).toContain("Event not found");
  });
});

describe("GET /api/v1/events/:idOrSlug/share", () => {
  it("gives the share URL and per-platform links, by id or slug, without logging in", async () => {
    const event = await createEvent();
    const byId = await request(app).get(`/api/v1/events/${event.id}/share`);
    expect(byId.status).toBe(200);
    expect(byId.body.data.url).toBe(event.shareUrl);
    expect(Object.keys(byId.body.data.links).sort()).toEqual([
      "email",
      "facebook",
      "linkedin",
      "telegram",
      "whatsapp",
      "x",
    ]);

    const bySlug = await request(app).get(`/api/v1/events/${event.slug}/share`);
    expect(bySlug.body.data.url).toBe(event.shareUrl);
  });
});
