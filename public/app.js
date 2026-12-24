// Eventful web app: a small single-page client for the API. Plain browser JavaScript, no build.
// Pages are chosen from the URL hash (#/tickets, #/event/<id>, ...). Every value from the API is
// put on the page with textContent (via h() below), never as HTML, so user content can't run code.
"use strict";

// ---------- tiny DOM helper ----------
/** h("p", { class: "muted" }, "text", childNode) -> <p class="muted">text…</p>. Strings become text nodes. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(
      child instanceof Node ? child : document.createTextNode(String(child)),
    );
  }
  return el;
}
const view = document.getElementById("view");
// Drop null/false first: replaceChildren(null) would put the literal text "null" on the page.
const render = (...nodes) =>
  view.replaceChildren(...nodes.flat().filter((n) => n != null && n !== false));
const naira = (kobo) =>
  kobo === 0
    ? "Free"
    : new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        maximumFractionDigits: 0,
      }).format(kobo / 100);
const when = (iso) =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
const flash = (text, tone = "ok") => h("div", { class: `flash ${tone}` }, text);

// ---------- session (tokens in localStorage, refreshed automatically) ----------
const store = {
  get: (k) => {
    try {
      return JSON.parse(localStorage.getItem(k));
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      v == null
        ? localStorage.removeItem(k)
        : localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
};
const session = {
  get user() {
    return store.get("eventful.user");
  },
  save(user, tokens) {
    if (user) store.set("eventful.user", user);
    store.set("eventful.tokens", tokens);
  },
  clear() {
    store.set("eventful.user", null);
    store.set("eventful.tokens", null);
  },
  tokens() {
    return store.get("eventful.tokens");
  },
};

class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.body = body;
  }
}

async function refreshTokens() {
  const refreshToken = session.tokens()?.refreshToken;
  if (!refreshToken) return false;
  const res = await fetch("/api/v1/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken }),
  });
  if (!res.ok) return false;
  session.save(null, (await res.json()).data);
  return true;
}

/** fetch wrapper: JSON in/out, bearer token, one automatic refresh on 401. Returns `data`. */
async function api(path, { method = "GET", body, raw = false } = {}) {
  const call = () =>
    fetch(path, {
      method,
      headers: {
        ...(body && { "Content-Type": "application/json" }),
        ...(session.tokens() && {
          Authorization: `Bearer ${session.tokens().accessToken}`,
        }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  let res = await call();
  if (res.status === 401 && session.tokens() && (await refreshTokens()))
    res = await call();
  if (res.status === 401 && session.tokens()) {
    session.clear();
    updateNav();
  }
  if (raw) {
    if (!res.ok) throw new ApiError(res.status, null);
    return res;
  }
  const json = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json);
  return json?.data;
}

/** Runs an async action from a button, showing errors above the page instead of failing silently. */
async function attempt(fn, button) {
  if (button) button.disabled = true;
  try {
    await fn();
  } catch (err) {
    view.prepend(flash(err.message, "bad"));
    window.scrollTo(0, 0);
  } finally {
    if (button) button.disabled = false;
  }
}

// ---------- navigation ----------
let unread = 0;
function updateNav() {
  const user = session.user;
  const link = (href, label) =>
    h(
      "a",
      {
        href,
        class:
          location.hash.startsWith(href) && href !== "#/" ? "active" : null,
      },
      label,
    );
  const items = [link("#/", "Events")];
  if (user?.role === "eventee") items.push(link("#/tickets", "My tickets"));
  if (user?.role === "creator")
    items.push(
      link("#/dashboard", "Dashboard"),
      link("#/new-event", "New event"),
    );
  if (user) {
    items.push(
      h(
        "a",
        { href: "#/notifications" },
        "🔔",
        unread ? h("span", { class: "badge" }, unread) : null,
      ),
    );
    items.push(
      h(
        "a",
        {
          href: "#/",
          onclick: () => {
            session.clear();
            updateNav();
          },
        },
        `Log out (${user.name})`,
      ),
    );
  } else {
    items.push(link("#/login", "Log in"), link("#/register", "Sign up"));
  }
  document.getElementById("nav").replaceChildren(...items);
}

function requireRole(role) {
  if (session.user?.role === role) return true;
  render(
    flash(
      session.user ? `This page is for ${role}s.` : "Please log in first.",
      "bad",
    ),
    h("a", { href: "#/login" }, "Log in"),
  );
  return false;
}

// ---------- pages ----------
async function eventsPage() {
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const category = params.get("category") || "";
  const data = await api(
    `/api/v1/events?limit=50${category ? `&category=${encodeURIComponent(category)}` : ""}`,
  );
  const select = h(
    "select",
    {
      onchange: (e) =>
        (location.hash = e.target.value
          ? `#/?category=${e.target.value}`
          : "#/"),
    },
    ...[
      "",
      "concert",
      "theater",
      "sports",
      "cultural",
      "conference",
      "other",
    ].map((c) =>
      h(
        "option",
        { value: c, selected: c === category },
        c || "All categories",
      ),
    ),
  );
  render(
    h(
      "div",
      { class: "row spread" },
      h("h1", {}, "Upcoming events"),
      h("div", { style: "width:200px" }, select),
    ),
    data.items.length === 0
      ? h("p", { class: "muted" }, "No upcoming events yet.")
      : h(
          "div",
          { class: "grid" },
          ...data.items.map((e) =>
            h(
              "a",
              { href: `#/event/${e.id}`, class: "card event-card" },
              e.coverImageUrl
                ? h("img", { src: e.coverImageUrl, alt: "" })
                : null,
              h("strong", {}, e.title),
              h("span", { class: "muted" }, `${when(e.startsAt)} · ${e.venue}`),
              h(
                "div",
                { class: "row spread" },
                h("span", { class: "price" }, naira(e.priceKobo)),
                e.isSoldOut
                  ? h("span", { class: "pill bad" }, "Sold out")
                  : h("span", { class: "muted" }, `${e.seatsLeft} left`),
              ),
            ),
          ),
        ),
  );
}

async function eventPage(id) {
  const e = await api(`/api/v1/events/${encodeURIComponent(id)}`);
  const user = session.user;
  // Share link from the address the visitor is actually using, so it's right even if the
  // server's APP_BASE_URL is misconfigured (e.g. still localhost on Render).
  const shareUrl = `${location.origin}/e/${encodeURIComponent(e.slug)}`;

  const copy = h("button", { class: "secondary" }, "Copy share link");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      copy.textContent = "Copied ✓";
    } catch {
      prompt("Copy this link:", shareUrl);
    }
  });

  render(
    e.coverImageUrl
      ? h("img", { class: "detail-cover", src: e.coverImageUrl, alt: "" })
      : null,
    h("h1", {}, e.title),
    h(
      "p",
      { class: "muted" },
      `📅 ${when(e.startsAt)} · 📍 ${e.venue} · ${e.category}`,
    ),
    h(
      "p",
      { class: "price" },
      naira(e.priceKobo),
      " ",
      e.isSoldOut
        ? h("span", { class: "pill bad" }, "Sold out")
        : h(
            "span",
            { class: "muted" },
            `· ${e.seatsLeft} of ${e.capacity} seats left`,
          ),
    ),
    h("div", { class: "card", style: "white-space:pre-wrap" }, e.description),
    h("div", { class: "card" }, await ticketSection(e, user)),
    h(
      "div",
      { class: "row" },
      copy,
      h(
        "a",
        {
          class: "btn secondary",
          href: shareUrl,
          target: "_blank",
          rel: "noopener",
        },
        "Share page ↗",
      ),
      user?.role === "creator" && user.id === e.creatorId
        ? h(
            "a",
            { class: "btn secondary", href: `#/attendees/${e.id}` },
            "Attendees",
          )
        : null,
    ),
  );
}

/** What the visitor can do about tickets: always says something, never an empty space. */
async function ticketSection(e, user) {
  if (!user) {
    return h(
      "div",
      { class: "row spread" },
      h("span", {}, "Log in or sign up as an attendee to get a ticket."),
      h(
        "div",
        { class: "row" },
        h("a", { class: "btn", href: "#/login" }, "Log in"),
        h("a", { class: "btn secondary", href: "#/register" }, "Sign up"),
      ),
    );
  }
  if (user.role === "creator") {
    return h(
      "span",
      { class: "muted" },
      user.id === e.creatorId
        ? "This is your event. Attendees buy tickets from this page; see who's coming under Attendees."
        : "You're signed in as an event creator. Creator accounts can't buy tickets: log in with an attendee (eventee) account to get one.",
    );
  }
  // Eventee: show their ticket if they already have one (one ticket per eventee per event).
  const mine = (await api("/api/v1/tickets/mine")).find(
    (t) => t.eventId === e.id,
  );
  if (mine)
    return h(
      "div",
      { class: "row spread" },
      h("span", { class: "pill ok" }, "✓ You have a ticket for this event"),
      h("a", { class: "btn secondary", href: "#/tickets" }, "View ticket & QR"),
    );
  if (e.isSoldOut) return h("span", { class: "pill bad" }, "Sold out");
  if (new Date(e.startsAt) <= new Date())
    return h("span", { class: "muted" }, "This event has already started.");

  const buy = h(
    "button",
    {},
    e.priceKobo === 0
      ? "Get free ticket"
      : `Buy ticket · ${naira(e.priceKobo)}`,
  );
  buy.addEventListener("click", () =>
    attempt(async () => {
      const result = await api("/api/v1/payments/checkout", {
        method: "POST",
        body: { eventId: e.id },
      });
      if (result.kind === "payment")
        location.href = result.authorizationUrl; // off to Paystack; back via /app/payment
      else location.hash = "#/tickets";
    }, buy),
  );
  return h(
    "div",
    { class: "row spread" },
    h(
      "span",
      {},
      e.priceKobo === 0
        ? "Free entry: reserve your place."
        : "Pay securely with Paystack.",
    ),
    buy,
  );
}

function authPage(mode) {
  const form = h(
    "form",
    { class: "card", style: "max-width:420px" },
    mode === "register"
      ? [
          h("label", {}, "Name"),
          h("input", { name: "name", required: true, minlength: 2 }),
        ]
      : null,
    h("label", {}, "Email"),
    h("input", {
      name: "email",
      type: "email",
      required: true,
      autocomplete: "username",
    }),
    h("label", {}, "Password"),
    h("input", {
      name: "password",
      type: "password",
      required: true,
      minlength: mode === "register" ? 8 : 1,
      autocomplete: mode === "register" ? "new-password" : "current-password",
    }),
    mode === "register"
      ? [
          h("label", {}, "I want to"),
          h(
            "select",
            { name: "role" },
            h("option", { value: "eventee" }, "Attend events (eventee)"),
            h("option", { value: "creator" }, "Create events (creator)"),
          ),
        ]
      : null,
    h(
      "button",
      { type: "submit", style: "margin-top:14px;width:100%" },
      mode === "register" ? "Create account" : "Log in",
    ),
  );
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    attempt(async () => {
      const body = Object.fromEntries(new FormData(form));
      const data = await api(`/api/v1/auth/${mode}`, { method: "POST", body });
      session.save(data.user, data.tokens);
      connectRealtime();
      location.hash = data.user.role === "creator" ? "#/dashboard" : "#/";
    }, form.querySelector("button"));
  });
  render(
    h("h1", {}, mode === "register" ? "Create your account" : "Log in"),
    form,
  );
}

/** QR images need the auth header, so fetch them and show them as data: URLs (allowed by the CSP). */
async function qrImage(ticketId) {
  const img = h("img", { class: "qr", alt: "Ticket QR code" });
  try {
    const blob = await (
      await api(`/api/v1/tickets/${ticketId}/qr`, { raw: true })
    ).blob();
    const reader = new FileReader();
    reader.onload = () => (img.src = reader.result);
    reader.readAsDataURL(blob);
  } catch {
    img.alt = "QR unavailable";
  }
  return img;
}

async function ticketsPage() {
  if (!requireRole("eventee")) return;
  const tickets = await api("/api/v1/tickets/mine");
  if (tickets.length === 0)
    return render(
      h("h1", {}, "My tickets"),
      h("p", { class: "muted" }, "No tickets yet. "),
      h("a", { href: "#/" }, "Browse events"),
    );
  const cards = await Promise.all(
    tickets.map(async (t) =>
      h(
        "div",
        { class: "card row", style: "align-items:flex-start" },
        await qrImage(t.id),
        h(
          "div",
          { style: "flex:1;min-width:240px" },
          h("h2", { style: "margin-top:0" }, t.event?.title || "Event"),
          h(
            "p",
            { class: "muted" },
            t.event ? `${when(t.event.startsAt)} · ${t.event.venue}` : "",
          ),
          h(
            "p",
            {},
            t.checkedIn
              ? h(
                  "span",
                  { class: "pill ok" },
                  `Checked in ${when(t.scannedAt)}`,
                )
              : h("span", { class: "pill" }, "Show this QR at the door"),
          ),
          await remindersPanel(t),
        ),
      ),
    ),
  );
  render(h("h1", {}, "My tickets"), ...cards);
}

const describeOffset = (m) =>
  (m % 1440 === 0
    ? `${m / 1440} day(s)`
    : m % 60 === 0
      ? `${m / 60} hour(s)`
      : `${m} min`) + " before";

async function remindersPanel(ticket) {
  const box = h("div", {});
  const load = async () => {
    const r = await api(`/api/v1/tickets/${ticket.id}/reminders`);
    const amount = h("input", {
      type: "number",
      min: 1,
      value: 2,
      style: "width:90px",
    });
    const unit = h(
      "select",
      { style: "width:110px" },
      h("option", { value: 60 }, "hours"),
      h("option", { value: 1440 }, "days"),
      h("option", { value: 1 }, "minutes"),
    );
    const add = h("button", { class: "secondary" }, "Add reminder");
    add.addEventListener("click", () =>
      attempt(async () => {
        await api(`/api/v1/tickets/${ticket.id}/reminders`, {
          method: "POST",
          body: { offsetMinutes: Number(amount.value) * Number(unit.value) },
        });
        await load();
      }, add),
    );
    const mute = h(
      "label",
      { class: "row", style: "color:inherit" },
      h("input", {
        type: "checkbox",
        style: "width:auto",
        checked: r.muteCreatorReminders,
        onchange: (e) =>
          attempt(async () => {
            await api(`/api/v1/tickets/${ticket.id}/reminders/settings`, {
              method: "PATCH",
              body: { muteCreatorReminders: e.target.checked },
            });
            await load();
          }),
      }),
      "Mute the organiser's reminders",
    );
    box.replaceChildren(
      h("strong", {}, "Reminders"),
      r.items.length === 0
        ? h("p", { class: "muted" }, "None scheduled.")
        : h(
            "ul",
            { class: "plain" },
            ...r.items.map((x) =>
              h(
                "li",
                { class: "row spread" },
                h(
                  "span",
                  {},
                  `${describeOffset(x.offsetMinutes)} (${when(x.sendAt)}) `,
                  h(
                    "span",
                    { class: `pill ${x.status === "sent" ? "ok" : ""}` },
                    x.source === "creator" ? "organiser" : "mine",
                  ),
                  " ",
                  x.status !== "pending"
                    ? h("span", { class: "muted" }, x.status)
                    : null,
                ),
                x.source === "eventee" && x.status === "pending"
                  ? h(
                      "button",
                      {
                        class: "secondary",
                        onclick: () =>
                          attempt(async () => {
                            await api(
                              `/api/v1/tickets/${ticket.id}/reminders/${x.id}`,
                              { method: "DELETE" },
                            );
                            await load();
                          }),
                      },
                      "Remove",
                    )
                  : null,
              ),
            ),
          ),
      h(
        "div",
        { class: "row", style: "margin-top:8px" },
        amount,
        unit,
        h("span", { class: "muted" }, "before"),
        add,
      ),
      mute,
    );
  };
  await load().catch((err) => box.replaceChildren(flash(err.message, "bad")));
  return box;
}

async function dashboardPage() {
  if (!requireRole("creator")) return;
  const [overview, events] = await Promise.all([
    api("/api/v1/analytics/overview"),
    api("/api/v1/analytics/events"),
  ]);
  const stat = (label, value) =>
    h(
      "div",
      { class: "stat" },
      h("b", {}, value),
      h("span", { class: "muted" }, label),
    );
  render(
    h(
      "div",
      { class: "row spread" },
      h("h1", {}, "Dashboard"),
      h(
        "div",
        { class: "row" },
        h("a", { class: "btn", href: "#/new-event" }, "New event"),
        h("a", { class: "btn secondary", href: "/checkin" }, "Door check-in"),
      ),
    ),
    h(
      "div",
      { class: "stats" },
      stat("Tickets sold", overview.ticketsSold),
      stat("Attendees (scanned)", overview.attendees),
      stat("Unique eventees", overview.uniqueEventees),
      stat("Check-in rate", `${overview.checkInRate}%`),
      stat("Revenue", naira(overview.revenueKobo)),
      stat(
        "Events (upcoming)",
        `${overview.events.total} (${overview.events.upcoming})`,
      ),
    ),
    h("h2", {}, "Your events"),
    events.length === 0
      ? h("p", { class: "muted" }, "No events yet.")
      : h(
          "div",
          { class: "card", style: "overflow-x:auto" },
          h(
            "table",
            {},
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                ...[
                  "Event",
                  "Date",
                  "Sold",
                  "Attended",
                  "Check-in",
                  "Revenue",
                  "",
                ].map((c) => h("th", {}, c)),
              ),
            ),
            h(
              "tbody",
              {},
              ...events.map((e) =>
                h(
                  "tr",
                  {},
                  h(
                    "td",
                    {},
                    h("a", { href: `#/event/${e.eventId}` }, e.title),
                  ),
                  h("td", {}, when(e.startsAt)),
                  h("td", {}, `${e.ticketsSold}/${e.capacity}`),
                  h("td", {}, e.attendees),
                  h("td", {}, `${e.checkInRate}%`),
                  h("td", {}, naira(e.revenueKobo)),
                  h(
                    "td",
                    {},
                    h("a", { href: `#/attendees/${e.eventId}` }, "Attendees"),
                  ),
                ),
              ),
            ),
          ),
        ),
  );
}

async function attendeesPage(eventId) {
  if (!requireRole("creator")) return;
  const [event, data] = await Promise.all([
    api(`/api/v1/events/${eventId}`),
    api(`/api/v1/events/${eventId}/attendees`),
  ]);
  render(
    h("h1", {}, `Attendees · ${event.title}`),
    h(
      "p",
      { class: "muted" },
      `${data.items.length} ticket holder(s), ${data.items.filter((a) => a.checkedIn).length} checked in.`,
    ),
    h(
      "div",
      { class: "card", style: "overflow-x:auto" },
      data.items.length === 0
        ? h("p", { class: "muted" }, "No tickets sold yet.")
        : h(
            "table",
            {},
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                ...["Name", "Email", "Paid", "Bought", "Status"].map((c) =>
                  h("th", {}, c),
                ),
              ),
            ),
            h(
              "tbody",
              {},
              ...data.items.map((a) =>
                h(
                  "tr",
                  {},
                  h("td", {}, a.name),
                  h("td", {}, a.email),
                  h("td", {}, naira(a.pricePaidKobo)),
                  h("td", {}, when(a.purchasedAt)),
                  h(
                    "td",
                    {},
                    a.checkedIn
                      ? h(
                          "span",
                          { class: "pill ok" },
                          `In · ${when(a.scannedAt)}`,
                        )
                      : h("span", { class: "pill" }, "Not yet"),
                  ),
                ),
              ),
            ),
          ),
    ),
  );
}

function newEventPage() {
  if (!requireRole("creator")) return;
  const field = (label, input) => [h("label", {}, label), input];
  const form = h(
    "form",
    { class: "card" },
    field("Title", h("input", { name: "title", required: true, minlength: 3 })),
    field(
      "Description",
      h("textarea", { name: "description", required: true, minlength: 10 }),
    ),
    h(
      "div",
      { class: "two" },
      h(
        "div",
        {},
        field(
          "Category",
          h(
            "select",
            { name: "category" },
            ...[
              "concert",
              "theater",
              "sports",
              "cultural",
              "conference",
              "other",
            ].map((c) => h("option", { value: c }, c)),
          ),
        ),
      ),
      h(
        "div",
        {},
        field("Venue", h("input", { name: "venue", required: true })),
      ),
      h(
        "div",
        {},
        field(
          "Starts",
          h("input", {
            name: "startsAt",
            type: "datetime-local",
            required: true,
          }),
        ),
      ),
      h(
        "div",
        {},
        field(
          "Ends (optional)",
          h("input", { name: "endsAt", type: "datetime-local" }),
        ),
      ),
      h(
        "div",
        {},
        field(
          "Price in ₦ (0 = free)",
          h("input", {
            name: "price",
            type: "number",
            min: 0,
            step: "1",
            value: 0,
            required: true,
          }),
        ),
      ),
      h(
        "div",
        {},
        field(
          "Capacity",
          h("input", {
            name: "capacity",
            type: "number",
            min: 1,
            value: 100,
            required: true,
          }),
        ),
      ),
    ),
    field(
      "Cover image URL (https, optional)",
      h("input", {
        name: "coverImageUrl",
        type: "url",
        placeholder: "https://…",
      }),
    ),
    field(
      "Default reminders for ticket holders",
      h(
        "div",
        { class: "row" },
        ...[
          [10080, "1 week before"],
          [1440, "1 day before"],
          [180, "3 hours before"],
          [60, "1 hour before"],
        ].map(([m, label]) =>
          h(
            "label",
            { class: "row", style: "margin:0;color:inherit" },
            h("input", {
              type: "checkbox",
              name: "offset",
              value: m,
              style: "width:auto",
              checked: m === 1440 || m === 10080,
            }),
            label,
          ),
        ),
      ),
    ),
    h("button", { type: "submit", style: "margin-top:14px" }, "Create event"),
  );
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    attempt(async () => {
      const f = new FormData(form);
      const body = {
        title: f.get("title"),
        description: f.get("description"),
        category: f.get("category"),
        venue: f.get("venue"),
        startsAt: new Date(f.get("startsAt")).toISOString(), // datetime-local is local time -> ISO with Z
        ...(f.get("endsAt") && {
          endsAt: new Date(f.get("endsAt")).toISOString(),
        }),
        priceKobo: Math.round(Number(f.get("price")) * 100), // ₦ -> kobo, as an integer
        capacity: Number(f.get("capacity")),
        ...(f.get("coverImageUrl") && {
          coverImageUrl: f.get("coverImageUrl"),
        }),
        reminderOffsetsMinutes: f.getAll("offset").map(Number),
      };
      const event = await api("/api/v1/events", { method: "POST", body });
      location.hash = `#/event/${event.id}`;
    }, form.querySelector("button[type=submit]"));
  });
  render(h("h1", {}, "New event"), form);
}

async function notificationsPage() {
  if (!session.user) return render(flash("Please log in first.", "bad"));
  const items = await api("/api/v1/notifications");
  unread = 0;
  updateNav();
  render(
    h("h1", {}, "Notifications"),
    items.length === 0
      ? h("p", { class: "muted" }, "Nothing yet. Reminders will appear here.")
      : h(
          "div",
          {},
          ...items.map((n) =>
            h(
              "div",
              { class: "card" },
              h(
                "div",
                { class: "row spread" },
                h("strong", {}, n.title),
                h("span", { class: "muted" }, when(n.createdAt)),
              ),
              h("p", { style: "white-space:pre-wrap;margin-bottom:0" }, n.body),
            ),
          ),
        ),
  );
  await Promise.all(
    items
      .filter((n) => !n.read)
      .map((n) =>
        api(`/api/v1/notifications/${n.id}/read`, { method: "PATCH" }).catch(
          () => {},
        ),
      ),
  );
}

/** Paystack sends the payer back to /app/payment?reference=… : confirm and show the result. */
async function paymentReturnPage() {
  const reference = new URLSearchParams(location.search).get("reference");
  history.replaceState(null, "", "/app#/tickets"); // so a refresh doesn't re-run this
  render(h("h1", {}, "Confirming your payment…"));
  try {
    const result = await api(
      `/api/v1/payments/verify?reference=${encodeURIComponent(reference || "")}`,
    );
    if (result.status === "success") {
      render(flash("Payment confirmed: your ticket is ready 🎉"));
      setTimeout(route, 1200);
    } else
      render(
        flash(
          result.status === "processing"
            ? "Payment received; your ticket is being issued. Refresh in a moment."
            : `Payment ${result.status}.`,
          result.status === "processing" ? "ok" : "bad",
        ),
        h("a", { href: "#/" }, "Back to events"),
      );
  } catch (err) {
    render(
      flash(err.message, "bad"),
      h("a", { href: "#/tickets" }, "My tickets"),
    );
  }
}

// ---------- live notifications over Socket.IO ----------
let socket;
function connectRealtime() {
  if (!window.io || !session.tokens()) return;
  socket?.disconnect();
  socket = window.io({ auth: { token: session.tokens().accessToken } });
  socket.on("notification", (n) => {
    unread += 1;
    updateNav();
    view.prepend(flash(`🔔 ${n.title}`));
  });
  socket.on("connect_error", async () => {
    if (await refreshTokens()) connectRealtime();
  });
}

// ---------- router ----------
const routes = [
  [/^#\/?(\?.*)?$/, eventsPage],
  [/^#\/event\/([^/?]+)/, eventPage],
  [/^#\/login/, () => authPage("login")],
  [/^#\/register/, () => authPage("register")],
  [/^#\/tickets/, ticketsPage],
  [/^#\/dashboard/, dashboardPage],
  [/^#\/new-event/, newEventPage],
  [/^#\/attendees\/([^/?]+)/, attendeesPage],
  [/^#\/notifications/, notificationsPage],
];

async function route() {
  updateNav();
  if (location.pathname === "/app/payment") return paymentReturnPage();
  const hash = location.hash || "#/";
  const match = routes.find(([pattern]) => pattern.test(hash));
  if (!match)
    return render(
      h("h1", {}, "Not found"),
      h("a", { href: "#/" }, "Back to events"),
    );
  const [pattern, page] = match;
  try {
    await page(...hash.match(pattern).slice(1));
  } catch (err) {
    render(flash(err.message, "bad"));
  }
}

window.addEventListener("hashchange", route);
connectRealtime();
route();
