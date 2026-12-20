# Eventful: design decisions log

A running record of *why* the project is built this way. A new section is added at each step.

## Confirmed requirements (from the brief + clarifications)
- One fixed role per account (`creator` | `eventee`), chosen at signup.
- "Applying" to an event = getting a ticket. Paid events go through Paystack; free events issue the ticket immediately. No creator approval step.
- One ticket per eventee per event; single price + capacity; no tiers.
- Tickets bought = confirmed tickets. Attendees = eventees whose QR was scanned.
- The event's creator scans QR codes via `POST /events/:id/check-in`.
- UI: minimal vanilla HTML (time-boxed; deadline 18 Dec).
- Notifications: email + WebSocket.
- Reminders: creators set default offsets that apply to all ticket holders. Eventees add personal reminders and can mute the creator defaults for themselves. Reminders are stored relative to the event date, so they move when the event is rescheduled. Only creators can change the event date.
- Out of scope: refunds/cancellations, Paystack payouts/subaccounts. Sharing = share links + OG preview page.

## Step 1: Scaffold
| Decision | Why |
|---|---|
| Express 5 (not NestJS) | Layering stays visible. Express 5 also forwards rejected promises to the error handler, so no `asyncHandler` wrapper is needed. |
| TypeScript 6 (not 7) | ts-jest supports TS < 7. TS 7 is the new native compiler, and the Jest tooling hasn't caught up yet. |
| Node 22 via fnm + `.nvmrc` | Node 20 is end-of-life. Pinning per project leaves other projects on their own versions; Render reads `.nvmrc` too. |
| `module: nodenext`, no `"type": "module"` | TS follows Node's real module rules; output is CommonJS, which avoids Jest's ESM rough edges. |
| `strict` + `noUncheckedIndexedAccess` | Index lookups (`arr[0]`, `record[key]`) can be undefined, and the compiler makes us handle that (e.g. Mongoose readyState 99). |
| `isolatedModules` | Each file compiles on its own: fast ts-jest/tsx. Type-checking runs separately (`npm run typecheck`). |
| Two tsconfigs | Base covers src + tests (editor, typecheck, Jest). Build covers src only, so tests never ship in dist/. |
| Zod-validated env | Fails fast at startup with a readable error, and gives typed config (`env.PORT: number`). |
| `AppError` vs everything else | AppError = expected, message is safe to show. Any other error = bug → generic 500, logged server-side. |
| `createApp()` factory | Tests get a fresh app without a port or DB; dependencies can be injected later. |
| `/health` ignores DB state for its status code | Liveness check: restarting the process can't fix a DB outage. |

## Step 2: Auth and roles
| Decision | Why |
|---|---|
| Types inferred from the Mongoose schema (`InferSchemaType`) | One source of truth, like `z.infer`. `role` is inferred as `'creator' \| 'eventee'` from the `as const` enum. |
| `ROLES` as a const tuple | One array drives the Mongoose enum, the Zod enum and the `Role` type. |
| `validated(schemas, handler)` wrapper | The generic `S` is inferred from the schemas passed in, so `req.valid.body` is typed from the same schema that validated it. A separate middleware + hand-typed controller could drift. Type-level tests (`@ts-expect-error`) prove it. |
| Clean-then-validate emails (`.trim().toLowerCase().pipe(z.email())`) | Zod 4 runs `z.email()`'s format check before `.trim()`; a pasted email with spaces was rejected. Found by a unit test. |
| Declaration merging for `req.user` (optional) + `getAuthUser()` | Typed everywhere with no casts; optional because public routes really have no user; the helper narrows it to `AuthUser` and fails safe with a 401. |
| Parse JWT payloads with Zod instead of `as` | `jwt.verify` returns loosely typed data. Data from outside the process is parsed, not cast. |
| scrypt (Node built-in) instead of bcrypt | No native add-on to rebuild across Node versions or OSes; scrypt is memory-hard and strong for this purpose. |
| Short-lived JWT access token (15 min) + opaque refresh token | The refresh token is looked up in the DB on every use anyway, so it doesn't need to be a JWT. |
| Refresh tokens stored as SHA-256 hashes | A DB leak doesn't give working tokens. A fast hash is fine because the token is 48 random bytes. |
| Rotation with token families + reuse detection | Replaying a revoked token revokes the whole session, which shuts out a thief who stole a token. Trade-off: two genuinely simultaneous refreshes from one client also end the session. |
| Atomic `findOneAndUpdate` to claim a token | Two parallel refreshes with one token can't both succeed (tested). |
| Unique index for duplicate emails, not a pre-check | A pre-check has a race between two sign-ups; the index is the real guarantee (error code 11000 → 409). |
| Same 401 for wrong password and unknown email, plus a dummy hash check | Neither the message nor the response time reveals which emails are registered. |
| Refresh token in the JSON body (not a cookie) | Simpler to test with Swagger/Postman under the deadline. An httpOnly cookie is safer against XSS, and the change would be small. |
| One in-memory MongoDB per test run, one database per test file | A real MongoDB without installing one; files run in parallel without sharing data. |

## Step 3: Events, caching, rate limiting
| Decision | Why |
|---|---|
| `Cache` interface with Redis and in-memory implementations | Services depend on the abstraction (dependency inversion). Redis in dev/production, memory for tests or when `REDIS_URL` is unset; the choice is made in one place. |
| Cache-aside via `cached(key, ttl, load)` | Read the cache; on a miss run the DB query and store the result. `T` is inferred from `load`. Errors from `load` (404s) are never cached. |
| `T extends JsonValue` (recursive type) | A cache round-trips through JSON, so a `Date` comes back as a string. The constraint makes caching a non-JSON-safe value a compile error. Type-level test proves it. |
| DTOs as `type` aliases with ISO-string dates | Interfaces aren't assignable to an index-signature type (they can be merged/extended later), so they fail `JsonValue`; aliases pass. String dates make a cached DTO identical to a fresh one. Both checked with the compiler. |
| Cache fails open | Redis errors are logged and the request falls back to MongoDB. A cache is an optimisation, never a reason to fail. |
| Versioned list keys (`events:list:v{n}:...`) | One write can affect many cached pages. Bumping a version (one `INCR`) invalidates them all in O(1); old keys expire on their own. Avoids `SCAN`/`KEYS` over Redis. |
| TTLs: 60 s lists, 5 min details; `/events/mine` uncached | Lists change most often and tolerate brief staleness; owners must see their own edits immediately, and that page is low-traffic. |
| Money as integer kobo (`priceKobo`) | No floating-point rounding errors; Paystack takes kobo, so no conversion at payment time. |
| Strict ISO-8601 dates (`z.iso.datetime({ offset: true })`), not `z.coerce.date()` | Coerce accepts ambiguous input (`null` becomes 1970). Event times need one unambiguous, timezone-aware format. |
| Cross-field rules: `.refine` on create, service checks on update | A PATCH may send only `endsAt`; it has to be checked against the stored `startsAt`. |
| Compound index `{ category: 1, startsAt: 1 }` | Matches the listing query, following MongoDB's Equality-Sort-Range rule. |
| ObjectId params validated as 400 | A malformed id would otherwise throw a Mongoose CastError and become a 500. |
| `/mine` registered before `/:idOrSlug` | Express matches routes in order; otherwise "mine" is treated as a slug. |
| Rate limiting: 100/min on `/api`, 10 per 15 min on login/register/refresh | Broad abuse protection, plus a strict budget on endpoints that take passwords or tokens, which makes brute-force guessing impractical. |
| Redis-backed rate-limit store, fail open | Counters are shared across instances and survive restarts. If Redis is down, requests pass (availability over strictness). |
| `trust proxy` from `TRUST_PROXY` | Behind Render's proxy every request would otherwise share the proxy's IP, so one bucket would be shared by all users. |
| Tests force `REDIS_URL=""` and high limits | Tests never touch your real Redis; the limiter is tested on its own with a limit of 2. |

## Step 4: Payments, tickets, QR codes
| Decision | Why |
|---|---|
| `PaymentGateway` interface + `PaystackClient`, injected via `createApp({ paymentGateway })` | Dependency injection with `createApp` as the composition root: production gets the real client, tests a fake. No network in tests, no module mocking. |
| Generic `request<T>(path, schema: ZodType<T>)` | One place for auth headers, timeout, Paystack's `{status, message, data}` wrapper and errors; `T` is inferred from the schema, so the return type always matches what was validated. |
| Paystack failures become 502 Bad Gateway | The fault is upstream, not the client's (4xx) and not a bug in our code (500). |
| Discriminated unions: `CheckoutResult`, `FulfillmentOutcome`, `SignatureCheck`, `TicketCodeCheck` | Each result names its situation (`kind`/`ok`); narrowing gives each branch exactly its fields. |
| Exhaustive `switch` with a `never` default | Adding an outcome without handling it is a compile error (verified by adding a fake case). |
| Verify `Paystack-Signature` (whsec_, timestamped), fall back to deprecated `X-Paystack-Signature` | Current Paystack scheme; the timestamp (±300 s) blocks replays, and the signing secret can't call the API. |
| Webhook mounted with `express.raw()` before `express.json()` and the rate limiter | Signatures cover the exact bytes; re-serialised JSON may differ. Paystack retries shouldn't use up an IP budget. |
| Process-then-acknowledge webhooks | A processing error returns 500, so Paystack retries (free retries). Safe because fulfilment is fast and idempotent. |
| Idempotent `fulfill()`, shared by webhook and callback | Both paths can run for one payment, even at once. An atomic claim (`status ≠ success` to `success`) lets exactly one issue the ticket (tested with duplicate and concurrent deliveries). |
| Claim filter is "not yet success", not "pending" | A payment marked abandoned can still be completed on the same Paystack page; the earlier version could recurse forever. Found in code review, now tested. |
| Amount and currency checked against our own record | Never trust an amount from outside; a mismatch fails the payment. |
| Atomic seat reservation (`$expr: ticketsSold < capacity` + `$inc`) | Check and increment in one document operation: no overselling, even when racing for the last seat (tested). |
| Paid-but-no-seat leaves status `success` with `needsRefund: true` | Records the truth (money arrived) and flags it; refunds are out of scope. |
| Payment created before calling Paystack | A fast webhook always finds the record. |
| Idempotent checkout (reuses an open payment < 30 min old) | A double-click can't create two payments the user might both pay. |
| Unknown references acknowledged and ignored; `metadata.app = "eventful"` | The Paystack test account is shared with other apps. |
| Unique index `(event, user)` on tickets | "One ticket per eventee per event", enforced by the database, not just checked in code. |
| QR content = `EVT1.<ticketId>.<HMAC-SHA256>`, derived not stored | A forged or edited code fails the signature check before any DB lookup; separate `QR_SIGNING_SECRET` (one secret per purpose); the version prefix allows format changes. |
| QR PNG generated on request, owner-only, 404 for others | No image storage; 404 (not 403) doesn't confirm someone else's ticket exists. |
| `creator` copied onto tickets and payments | Creator dashboards (attendees, payments, analytics in step 7) query one collection by an indexed field. |
| Money totals via aggregation with real ObjectIds | Summed inside MongoDB; `aggregate()` doesn't apply schema casting, so string ids would silently match nothing. |
| `returnDocument: "after"` instead of `new: true` | `new` is deprecated in Mongoose 9. |
| No multi-document transactions | Standalone MongoDB (local, tests) doesn't support them. Ordering + atomic single-document updates + unique indexes cover the races; a crash mid-fulfilment leaves the payment `success` with no ticket (`in_progress`), which would need manual repair. On Atlas (a replica set), transactions would close that gap. |

## Step 5: QR check-in
| Decision | Why |
|---|---|
| QR holds a check-in URL (`/checkin?code=EVT1...`), not the bare code | Any phone camera opens a link, so door staff need no scanner app. The URL is only a wrapper: security still comes from the signed code plus the server's checks. A stranger who scans it just gets a login page. |
| The API accepts the bare code or the full URL | A future dedicated scanner app can send either; `extractTicketCode` normalises both. |
| `POST /api/v1/tickets/check-in` (event derived from the ticket) + optional `eventId` lock | The URL flow can't know the event in advance. The lock stops a valid ticket for another of the creator's events being admitted at the wrong door. |
| Check order: signature, ownership, event lock, atomic scan | Forgeries never reach the DB; non-owners learn nothing about the ticket; the atomic `scannedAt: null` claim means exactly one of two simultaneous scans succeeds (tested). |
| `CheckInResult` discriminated union + exhaustive switch | Six distinct outcomes, each mapped to a status and message the door staff can act on; a new outcome that isn't handled is a compile error. |
| Check-in page: plain HTML + external JS, `textContent` only | Helmet's CSP allows scripts only from this origin, so the JS lives in its own file. `textContent` instead of `innerHTML` means attendee names can't inject HTML/JS (XSS). |
| Disabled `upgrade-insecure-requests` in the CSP | It forces HTTPS, which breaks the page over plain-http LAN testing (`http://192.168.x.x:4000`). Production on Render is HTTPS anyway. |
| `public/` resolved as `path.resolve(__dirname, "..", "public")` | Works from both `src/` (dev) and `dist/` (production): both are one level below the project root. |
| Mongoose infers `default: null` fields as `T \| null \| undefined` | Documents saved before a field existed won't have it, so the type includes `undefined`; the code accepts all three. |
| Expected logs silenced per test file | The payment tests deliberately trigger warnings; silencing them in that file keeps passing runs readable without hiding logs anywhere else. |

## Step 6: Reminders and notifications
| Decision | Why |
|---|---|
| Reminders stored as `offsetMinutes` + derived `sendAt` | The offset is the truth ("1 day before"); `sendAt` exists for one indexed query (`{status, sendAt}`). Rescheduling recomputes every pending `sendAt` in one pipeline update, so reminders move with the event. |
| An exact `remindAt` is converted to an offset | "2 hours before" stays 2 hours before if the event moves. |
| Creator defaults vs eventee reminders (`source`), per-ticket mute | Matches the brief ("creators set... eventees set their own"); muting affects only that eventee. Unmute rebuilds from the current defaults. |
| `syncCreatorReminders`: keep sent, replace unsent, skip past offsets | Changing offsets never re-sends; buying a ticket close to the event doesn't trigger an instant "1 week to go". |
| Reminder scheduling is best-effort, outside the seat logic | A reminder failure must never undo a ticket that was just paid for. |
| Worker = poll every 60 s + atomic claim per reminder (pending to sending) | Same claim pattern as payments and check-in: two workers (instances or overlapping ticks) never send one reminder twice (tested). Restart-safe because state lives in MongoDB. |
| Runs inside the API process | Render's free tier has no background workers; the atomic claim keeps it correct even with several instances. |
| Stale `sending` claims are handed back after 10 min | Recovers reminders from a worker that crashed mid-send. |
| Retry with backoff (5, then 10 min), `failed` after 3 attempts | Transient errors recover; persistent ones stop instead of looping. |
| Late reminders still sent unless the event has started | A server restart shouldn't silently drop reminders; wording ("in 3 hours") is computed at send time from the real start. |
| Update pipelines need `{ updatePipeline: true }` in Mongoose 9 | Mongoose refuses array updates without it; found by checking the library source before running. |
| Notifier: inbox, then WebSocket, then email | The inbox is the source of truth (works offline); the push is instant for online users; email reaches everyone. An email failure is logged, not thrown, so retries never duplicate the inbox entry or the push. |
| `Mailer` interface: Brevo (HTTPS) > SMTP > console | Ported from RemindMe. Render blocks outbound SMTP on the free tier, so production uses Brevo's HTTPS API; with nothing configured, emails are printed so features stay testable. |
| Socket.IO on the same HTTP server; JWT in the handshake; room per user | One port; the same `verifyAccessToken` as REST; a room reaches every tab and device without tracking socket ids. Multiple instances would need the Socket.IO Redis adapter. |
| Worker takes `Pick<Notifier, "notify">`, not `Notifier` | A class with private fields only accepts genuine instances (TS compares those nominally); asking for just the method makes fakes possible. |
| `ReturnType<typeof nodemailer.createTransport>` | Derives the transporter type from the function instead of relying on how the @types package names it (it didn't match nodemailer 10). |

## Step 7: Analytics
| Decision | Why |
|---|---|
| Definitions: tickets bought = ticket documents; attendees = tickets with `scannedAt`; per-event buyers = tickets (one per eventee per event) | Maps each brief requirement onto data already recorded; revenue = sum of `pricePaidKobo` (paid-but-refund-flagged payments have no ticket, so they're excluded automatically). |
| MongoDB aggregation pipelines | Counting and summing happen in the database; only result rows cross the network. |
| `$facet` for the overview | Several groupings (totals, distinct buyers) over one matched set in a single query. |
| Distinct buyers via `$group` by user, then `$count` | Unlike `$addToSet` + `$size`, never builds one huge array in memory. |
| Per-event stats start from events + `$lookup` with an inner pipeline | Events with zero sales still get a row; the join aggregates inside, returning counts rather than ticket documents. |
| Aggregation output parsed with Zod | `aggregate<T>()` is an unchecked promise, like `as T`; a pipeline typo would otherwise produce `undefined` typed as `number`. |
| `z.instanceof(Types.ObjectId)` for `_id`s | Verified that Mongoose's ObjectId is the same class the driver returns. |
| Daily/hourly buckets with `$dateToString` + IANA timezone (default Africa/Lagos) | A 00:30 Lagos sale is the previous day in UTC; bucketing in UTC would misplace it. Timezones validated against `Intl.supportedValuesOf` (which omits "UTC", so that's allowed explicitly). |
| Cached 60 s with a per-creator version, bumped on ticket issue and check-in | Repeated dashboard loads come from Redis, yet a sale or a door scan shows up immediately (tested). |

## Step 8: Shareability
| Decision | Why |
|---|---|
| Public share page `/e/:slug`, server-rendered with Open Graph + Twitter Card tags | A backend can't post to social networks, but it controls how a shared link looks. Preview crawlers don't run JavaScript, so the tags must be in the HTML the server sends. |
| Share API (`/api/v1/events/:idOrSlug/share`) + `shareUrl` on every event | Any frontend (or Postman) gets the link and per-platform share URLs; public, because both creators and eventees share. |
| Per-platform "intent" URLs, every value `encodeURIComponent`-ed | Opens a pre-filled post on WhatsApp/X/Facebook/LinkedIn/Telegram/email; encoding stops a title like "Rock & Roll?" breaking the query string. |
| Web Share API button + copy link (in `share.js`) | On phones, the native share sheet reaches every installed app (including Instagram). External script because of the CSP. |
| `html` tagged template with a `SafeHtml` class | Escaping is the default for every interpolation, in text and attributes; only `html`/`raw()` produce markup. Tested with a `"><script>` title. |
| `SafeHtml` is a class with a `#private` field, not a branded string | A brand exists only at compile time, so at runtime markup and user text would be indistinguishable. The class is nominal at compile time (a string can't pass as one, proven with `@ts-expect-error`) and detectable at runtime via `instanceof`. |
| Cover images restricted to http(s) | `javascript:alert(1)` is a valid URL; escaping can't help when the danger is the scheme. |
| Dates in Africa/Lagos, prices via `Intl` (en-NG, NGN) | Previews and pages show local time and "₦2,500", not UTC timestamps and kobo. |
| Share page uses the cached `getEvent` | Viral links hit Redis, not MongoDB. |
| `.prettierrc.json`: `embeddedLanguageFormatting: "off"`; HTML assertions ignore whitespace | Prettier reformats `html`-tagged templates as embedded HTML, which broke exact-string tests (reproduced and fixed). Whitespace between tags doesn't change what browsers or crawlers see. |

## Step 9: Deployment, docs, audit
| Decision | Why |
|---|---|
| `render.yaml` Blueprint: free web service + free Key Value, same region (Frankfurt) | Infrastructure as code; one click creates both, and `REDIS_URL` is wired to the Key Value's internal URL (no public access, `ipAllowList: []`). Frankfurt is Render's closest region to Lagos; Atlas in the same region keeps DB latency low. |
| Render Key Value instead of Upstash | Free, already in the Render account, same private network. In-memory only, which is fine because cached data and rate-limit counters rebuild themselves. `allkeys-lru` eviction suits a cache. |
| `npm ci --include=dev` in the build | `NODE_ENV=production` makes npm skip devDependencies, but TypeScript is needed to build. |
| `MONGOMS_DISABLE_POSTINSTALL=1` | Skips downloading the test-only in-memory MongoDB binary (~100 MB) during production builds. |
| `APP_BASE_URL` falls back to `RENDER_EXTERNAL_URL` | Paystack callbacks, QR check-in links and share links are correct after deploy with nothing to configure (tested). |
| `JWT_ACCESS_SECRET` / `QR_SIGNING_SECRET` via `generateValue` | Render generates strong random secrets; nobody has to copy them around. |
| Atlas network access `0.0.0.0/0` | Render's free tier has no static outbound IPs; a strong DB password (and TLS) is the control. |
| Brevo for production email | Render's free instances block SMTP ports 25/465/587. |
| `npm audit`: production 0; 18 moderate dev-only advisories left in place | `--force` downgrades Jest; overriding `minimatch` worked but exposed a `glob` advisory needing more forced majors in Jest internals. Dev-only tooling processing our own patterns: risk accepted and documented in the README. |
| Swagger spec generated from the Zod schemas (`z.toJSONSchema`, input side) | The same schemas that validate requests document them, so the docs can't drift. Validated as OpenAPI 3.0.3 with swagger-parser, and checked rendering in headless Chrome under our CSP (no violations). The date-time regex Zod emits is stripped for readability (`format: date-time` remains). |
| Inline controller schemas exported (`CheckoutBody`, `CheckInBody`, ...) | The docs import the real schemas rather than copies. |
| Minimal web app: plain HTML/JS at `/app`, hash routing, `textContent` only | No build step, consistent with the vanilla-UI decision; XSS-safe by construction (checked with a malicious title in a headless browser). |
| Paystack `callback_url` = `/app/payment` | Payers land back in the web app, which calls `/payments/verify` and shows the ticket; the verify endpoint stays available for API clients. |
| CSP `img-src 'self' data: https:` | The default blocked external cover images on the share page (a step 8 bug found while building the UI); QR images use data: URLs. Scripts stay same-origin only. |
| `<link rel="icon" href="data:,">` | No favicon file, and no 404 on `/favicon.ico` in the console. |
