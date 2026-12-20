# Eventful

**An event ticketing API, built with Node.js and TypeScript.** Creators publish events; eventees discover them, pay with Paystack, and get a signed QR ticket that's scanned at the door. Along the way: flexible reminders (email, WebSocket and an in-app inbox), share pages with link previews, and creator analytics.

> ALT School Backend Engineering, semester exam project.
> **Live API:** _add your Render URL here after deployment_ (see [Deployment](#deployment-render--mongodb-atlas)) · **Web app:** `/app` · **Swagger UI:** `/docs` · **Design decisions:** [`DECISIONS.md`](DECISIONS.md) · **Postman:** [`docs/eventful.postman_collection.json`](docs/eventful.postman_collection.json)

---

## Requirements coverage

| Brief requirement | How it's met |
|---|---|
| **Authentication & authorization**: creators see their events and applicants; eventees see and attend events | JWT access tokens (15 min) and rotating refresh tokens with reuse detection. Each account has one fixed role, `creator` or `eventee`. Creators get `/events/mine` and `/events/:id/attendees`; eventees get the public listing, checkout and `/tickets/mine`. |
| **QR codes** to verify eventees at the door | Each ticket's QR holds a check-in link containing an HMAC-signed code. The creator scans it with any phone camera, and the server checks signature, ownership, event and "not used yet" atomically. |
| **Shareability** on any social platform | A public page `/e/:slug` with Open Graph and Twitter Card tags (link previews), per-platform share links, the native share sheet on phones, and a `shareUrl` on every event. |
| **Notifications**: creator-set and eventee-set reminders, "as flexible as possible" | Creators set default offsets (e.g. 1 week and 1 day before). Eventees add their own reminders, as an offset or an exact time, delete them, or mute the creator's defaults for themselves. Reminders move automatically when an event is rescheduled. Delivery is by email, WebSocket push and an in-app inbox. |
| **Analytics**: attendees, tickets bought, eventees scanned, all-time and per event | `/analytics/overview` gives all-time totals, `/analytics/events` one row per event (including events with no sales), and `/analytics/events/:id` adds daily sales and hourly check-ins. |
| **Payments** with Paystack; creators see payment details | Paystack checkout with webhook signature verification and a callback fallback. Fulfilment is idempotent and seat reservation never oversells. `/payments` gives creators a filterable list with totals. |
| Cache layer ("don't always hit the DB") | Redis cache-aside behind a `Cache` interface, with versioned keys for O(1) invalidation. It falls back to MongoDB if Redis is down. |
| Unit & integration tests | **135 tests in 22 suites** (Jest, Supertest, an in-memory MongoDB, real Socket.IO clients). |
| Rate limiting | 100 requests/min per IP across the API, and 10 per 15 min on login, register and refresh, stored in Redis. |
| API docs (Postman or Swagger) | **Both.** Swagger UI at `/docs`, with an OpenAPI 3 spec (`/openapi.json`) **generated from the Zod validation schemas** so it can't drift; and a Postman collection of 34 requests that pass ids and tokens between each other. |

## Web app

A small single-page client at **`/app`** (the bare domain redirects there), written in plain HTML and JavaScript with no build step:

- **Eventees:** browse and filter events, buy a ticket (paid tickets go through Paystack and come back to `/app/payment`), see ticket QR codes, manage reminders (add, remove, mute the organiser's), and get live notifications through Socket.IO.
- **Creators:** a dashboard with analytics and per-event stats, a create-event form (prices in naira, converted to kobo), attendee lists, and links to the door check-in page and each event's share page.

Every value from the API is inserted with `textContent`, never as HTML, so event titles and descriptions can't inject scripts (checked in a headless browser with an `<img onerror>` title).

## Tech stack

| Concern | Choice |
|---|---|
| Language / runtime | TypeScript 6 (strict, `noUncheckedIndexedAccess`), Node.js 22 |
| Framework | Express 5 (rejected promises reach the error handler, so no `asyncHandler`) |
| Database | MongoDB with Mongoose 9 (types inferred from schemas) |
| Validation | Zod 4: one schema gives both runtime validation and the static type |
| Cache / rate-limit store | Redis (ioredis), with an in-memory fallback |
| Payments | Paystack (`fetch`, no SDK) |
| Real-time | Socket.IO, authenticated with the same JWT as the REST API |
| Email | Brevo HTTPS API (production), SMTP via nodemailer (development), console fallback |
| QR codes | `qrcode` (PNG generated on request) |
| Tests | Jest + ts-jest, Supertest, mongodb-memory-server, socket.io-client |

## Project structure

```
src/
  app.ts                 # createApp(deps): composition root (real or fake dependencies)
  server.ts              # HTTP server + Socket.IO + reminder scheduler + graceful shutdown
  config/env.ts          # Zod-validated environment -> typed `env`
  lib/                   # infrastructure behind interfaces: cache, redis, paystack, mailer,
                         # realtime, qr, html (safe templating), password, db
  middleware/            # authenticate/requireRole, validated(), rateLimit, errorHandler
  docs/openapi.ts        # OpenAPI spec generated from the Zod schemas (served at /docs)
  modules/<feature>/     # model, schemas, service, controller, router per feature:
    auth/ users/ events/ payments/ tickets/ reminders/ notifications/ analytics/ health/
  types/                 # API response shapes; `req.user` via declaration merging
public/                  # web app (app.html/js/css), check-in page, share page script
tests/{unit,integration,helpers}/
docs/                    # Postman collection
```

Each feature folder is layered internally (router → controller → service → model). Grouping by feature keeps each one's types next to the code that uses them.

## Getting started

**Prerequisites:** Node.js 22 (see `.nvmrc`; with fnm or nvm, `cd` into the folder switches automatically), MongoDB, and optionally Redis (`brew install redis && brew services start redis`).

```bash
npm install
cp .env.example .env        # then fill in the values below
npm run dev                 # http://localhost:4000, restarts when code changes
```

### Environment variables

| Variable | Required | Notes |
|---|---|---|
| `MONGODB_URI` | ✅ | e.g. `mongodb://127.0.0.1:27017/eventful` or an Atlas `mongodb+srv://` URI |
| `JWT_ACCESS_SECRET` | ✅ | 32+ characters. Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `QR_SIGNING_SECRET` | ✅ | 32+ characters, generated the same way, and **different** from the JWT secret |
| `PAYSTACK_SECRET_KEY` | ✅ | `sk_test_...` from Paystack → Developers |
| `PAYSTACK_WEBHOOK_SECRET` | recommended | `whsec_...`: enables timestamped `Paystack-Signature` verification |
| `APP_BASE_URL` | ✅ in practice | Public URL of the API (your ngrok URL locally). Used for Paystack callbacks, QR check-in links and share links |
| `REDIS_URL` | optional | `redis://127.0.0.1:6379`, or a `rediss://` URL in the cloud. Without it, an in-memory cache is used |
| `TRUST_PROXY` | production | `1` on Render, so rate limits apply per client rather than per proxy |
| `BREVO_API_KEY` / `SMTP_*` / `MAIL_FROM_*` | optional | Email provider. With none set, emails are printed to the terminal |
| `REMINDER_POLL_SECONDS` | optional | How often the reminder worker runs (default 60) |
| `RATE_LIMIT_API_PER_MINUTE` / `RATE_LIMIT_AUTH_PER_15_MIN` | optional | Defaults 100 / 10 |

The app **refuses to start** with a readable list of problems if a required variable is missing or invalid.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Runs `src/` directly with tsx and restarts on change (no type-checking) |
| `npm run typecheck` | `tsc --noEmit` over `src/` and `tests/`, including type-level tests |
| `npm test` | Jest: unit and integration tests (downloads an in-memory MongoDB on first run) |
| `npm run check` | Type-check, then tests. **Run before every commit** |
| `npm run build` | Compiles `src/` to `dist/` (tests excluded) |
| `npm start` | Runs `dist/server.js` (production) |

### Trying payments and check-in locally

1. Run `ngrok http 4000`, then set `APP_BASE_URL` to the `https://…ngrok-free.app` URL and restart.
2. In Paystack → Developers, set the **test webhook URL** to `<APP_BASE_URL>/api/v1/payments/webhook`.
3. Import the Postman collection, set `baseUrl`, and run it top to bottom. Open the printed `authorizationUrl` and pay with a Paystack test card.
4. Fetch the ticket's QR code, scan it with a phone, and sign in on the check-in page as the creator.

## Deployment (Render + MongoDB Atlas)

`render.yaml` is a Render Blueprint that creates the API (**free web service**) and a **free Key Value** instance (Redis-compatible, used for the cache and rate limiting), both in Frankfurt.

1. **Atlas:** create a free M0 cluster (AWS, Frankfurt `eu-central-1`) and a database user. In *Network Access*, allow `0.0.0.0/0`: Render's free tier has no fixed outbound IPs, so the strong database password is the protection. Copy the connection string and add the database name: `…mongodb.net/eventful?retryWrites=true&w=majority`.
2. **Render:** *New → Blueprint*, pick this repository, then fill in the secrets it asks for (`MONGODB_URI`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRET`, `BREVO_API_KEY`, `MAIL_FROM_EMAIL`). The JWT and QR secrets are generated by Render. `APP_BASE_URL` defaults to the service's `RENDER_EXTERNAL_URL`.
3. **Paystack:** set the test webhook URL to `https://<service>.onrender.com/api/v1/payments/webhook`.
4. **Smoke test:** `GET /health` should show `"database":"connected","cache":"redis"`. Then run the Postman collection with `baseUrl` set to the Render URL.

**Free-tier notes:** the web service sleeps when idle and takes a little while to wake on the next request. Reminders due while it sleeps are sent late on wake (late reminders are still delivered unless the event has started), and Paystack retries any webhook that hits a cold start. To keep reminders punctual, ping `/health` every 10 minutes with a free uptime monitor. Outbound SMTP is blocked on free instances, which is why production email uses Brevo's HTTPS API.

## API overview

All JSON responses are `{ "data": … }` on success, or `{ "error": { "code", "message", "details?" } }` on failure. Money is in **kobo** (`250000` = ₦2,500). Dates are ISO-8601 with a timezone. 🔓 public · 🎟️ eventee · 🎤 creator · 👤 any logged-in user.

| Method & path | | Purpose |
|---|---|---|
| `GET /health` | 🔓 | Liveness, plus database and cache status |
| **Auth** `/api/v1/auth` | | |
| `POST /register` · `POST /login` | 🔓 | Returns the user and an `{ accessToken, refreshToken }` pair |
| `POST /refresh` · `POST /logout` | 🔓 | Rotates the refresh token / ends the session |
| `GET /me` | 👤 | The current user |
| **Events** `/api/v1/events` | | |
| `GET /` | 🔓 | Upcoming events, paginated, with `?category=` |
| `GET /:idOrSlug` · `GET /:idOrSlug/share` | 🔓 | One event / its share links |
| `GET /mine` | 🎤 | The creator's own events |
| `POST /` · `PATCH /:id` · `DELETE /:id` | 🎤 | Create / update (owner) / delete (owner, only with no sales) |
| `GET /:id/attendees` | 🎤 | Ticket holders and their check-in status |
| **Payments** `/api/v1/payments` | | |
| `POST /checkout` | 🎟️ | Free event: issues a ticket. Paid event: returns a Paystack `authorizationUrl` |
| `GET /verify?reference=` | 🔓 | Paystack callback: verifies the payment and issues the ticket |
| `POST /webhook` | Paystack | Signature-verified `charge.success` |
| `GET /` | 🎤 | Payments for the creator's events, with totals |
| **Tickets** `/api/v1/tickets` | | |
| `GET /mine` · `GET /:id/qr` | 🎟️ | My tickets / my ticket's QR code (PNG) |
| `POST /check-in` | 🎤 | Scan a ticket: `{ code, eventId? }` |
| `GET/POST /:id/reminders` | 🎟️ | List / add (`offsetMinutes` or `remindAt`) |
| `PATCH /:id/reminders/settings` · `DELETE /:id/reminders/:rid` | 🎟️ | Mute the creator's defaults / delete my reminder |
| **Notifications** `/api/v1/notifications` | | |
| `GET /` · `PATCH /:id/read` | 👤 | In-app inbox |
| **Analytics** `/api/v1/analytics` | | |
| `GET /overview` · `GET /events` · `GET /events/:id?tz=` | 🎤 | All-time totals / per event / one event with daily sales and hourly check-ins |
| **Pages & docs** | | |
| `GET /app` | 🔓 | Web app (`/` redirects here; `/app/payment` is Paystack's return page) |
| `GET /e/:slug` | 🔓 | Share page with link previews |
| `GET /checkin?code=` | 🔓 | Door check-in page (asks the creator to sign in) |
| `GET /docs` · `GET /openapi.json` | 🔓 | Swagger UI / the generated OpenAPI 3 spec |

**WebSocket:** `io(APP_BASE_URL, { auth: { token: accessToken } })`, then listen for `"notification"`.

### The payment flow

```mermaid
sequenceDiagram
  participant E as Eventee
  participant A as Eventful API
  participant P as Paystack
  E->>A: POST /payments/checkout {eventId}
  A->>A: create Payment (pending)
  A->>P: initialize(amount, reference)
  A-->>E: authorizationUrl
  E->>P: pays on Paystack's page
  par webhook
    P->>A: POST /payments/webhook (signed)
    A->>A: verify signature, fulfil()
  and redirect
    P-->>E: redirect to /app/payment?reference=
    E->>A: GET /payments/verify
    A->>P: verify(reference)
    A->>A: fulfil()
  end
  Note over A: fulfil() is idempotent: an atomic claim means<br/>one ticket, however many times it runs
  A-->>E: ticket + QR code
```

## How it's built (highlights)

The full reasoning, step by step, is in [`DECISIONS.md`](DECISIONS.md). The recurring ideas:

- **Parse, don't cast.** Requests, environment variables, JWT payloads, Paystack responses and webhooks, and even MongoDB aggregation results go through Zod. Types come from the schemas (`z.infer`, `InferSchemaType`), never hand-written next to them.
- **Atomic claims instead of locks.** Refresh-token rotation, payment fulfilment, ticket check-in and reminder sending all use one `findOneAndUpdate` with a guard in the filter, so concurrent requests can't both succeed. Each case has a concurrency test.
- **Interfaces at the edges** (`Cache`, `PaymentGateway`, `Mailer`, `Realtime`) are wired in one composition root, so tests inject fakes without module mocking.
- **Discriminated unions with exhaustive `switch`es** for every multi-outcome operation (checkout, fulfilment, check-in, signature checks). Forgetting to handle a case is a compile error.
- **Fail open on optional infrastructure.** If Redis is down, the cache and rate limiter step aside rather than taking the API down.

## Testing

```bash
npm run check
```

Integration tests run against a real MongoDB in memory, one per test file, so files run in parallel without sharing data. Paystack, email and WebSockets are replaced with fakes through `createApp({ paymentGateway })` and the interfaces above, except in `tests/unit/realtime.test.ts`, which uses real Socket.IO clients. Some tests are type-level: `@ts-expect-error` lines that `npm run typecheck` verifies (for example, that `validated()` infers request types, and that a `Date` can't be cached).

## Security

- Passwords hashed with **scrypt** (built into Node) and compared in constant time. Login gives the same response for an unknown email and a wrong password.
- Refresh tokens stored as SHA-256 hashes. Rotation with **reuse detection** revokes the whole session.
- Webhooks verified with HMAC-SHA512 over the raw body, with a **5-minute replay window**.
- QR codes HMAC-signed with their own secret. Check-in verifies the signature before touching the database.
- Helmet security headers and a Content-Security-Policy that allows scripts only from this origin. Server-rendered HTML escapes every interpolated value through a `SafeHtml` type.
- Validated ObjectIds (400s, not 500s), `http(s)`-only image URLs, rate limiting, and `trust proxy` configured.

### Dependency audit

`npm audit --omit=dev` reports **0 vulnerabilities in production dependencies**. `npm audit` lists 18 *moderate* advisories, all in **Jest's code-coverage tooling** (`minimatch` and `glob` via `test-exclude`), which runs only on a developer's machine during tests and never in the deployed app. Two fixes were tried and rejected:

- **`npm audit fix --force`** would downgrade Jest, a breaking change.
- **An npm `overrides` entry** forcing a patched `minimatch` worked (all tests passed), but it exposed a further `glob` advisory that would need yet more forced major versions inside Jest's internals.

Forcing untested major versions into the test runner is a greater risk than a pattern-matching issue in dev-only tooling that only ever processes the project's own glob patterns. The plan is to upgrade when Jest ships patched dependencies.

## Known limitations & next steps

- **No multi-document transactions.** A standalone local MongoDB doesn't support them. Atomic single-document updates and unique indexes cover the races, but a crash in the middle of fulfilment would need manual repair. On Atlas (a replica set), transactions would close that gap.
- **Socket.IO runs on a single instance.** Scaling out needs the Socket.IO Redis adapter.
- **Refunds and creator payouts are out of scope.** Payments that couldn't become tickets are flagged with `needsRefund`.
- **The web app is deliberately minimal** (plain JavaScript, no framework or build step). The API is the main deliverable, and any front end can consume it.
