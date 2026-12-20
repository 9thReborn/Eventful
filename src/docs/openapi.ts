import { z } from "zod";
import {
  LoginSchema,
  RefreshSchema,
  RegisterSchema,
} from "../modules/auth/auth.schemas";
import { TimeZone } from "../modules/analytics/analytics.controller";
import {
  CreateEventSchema,
  EventIdParams,
  EventLookupParams,
  ListEventsQuery,
  PaginationQuery,
  UpdateEventSchema,
} from "../modules/events/events.schemas";
import { ObjectIdString } from "../modules/events/events.schemas";
import {
  CheckoutBody,
  CreatorPaymentsQuery,
  VerifyQuery,
} from "../modules/payments/payments.controller";
import {
  AddReminderBody,
  ReminderSettingsBody,
} from "../modules/reminders/reminders.controller";
import {
  CheckInBody,
  TicketIdParams,
} from "../modules/tickets/tickets.controller";

/**
 * The OpenAPI (Swagger) spec is GENERATED from the same Zod schemas the routes validate with.
 * Change a schema and the docs change with it: they can't drift apart (the same single-source
 * idea as z.infer). Each route below is one entry: method, path, who can call it, and its schemas.
 */
type Role = "public" | "eventee" | "creator" | "user" | "paystack";

interface RouteDoc {
  method: "get" | "post" | "patch" | "delete";
  path: string; // OpenAPI style: /events/{id}
  tag: string;
  summary: string;
  role: Role;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  responses: Record<number, string>;
  description?: string;
}

const ROLE_NOTE: Record<Role, string> = {
  public: "Public: no login needed.",
  eventee: "Requires an **eventee** access token.",
  creator: "Requires a **creator** access token.",
  user: "Requires any access token.",
  paystack:
    "Called by Paystack; authenticated by the webhook signature header, not a token.",
};

const ROUTES: RouteDoc[] = [
  {
    method: "get",
    path: "/health",
    tag: "Health",
    summary: "Liveness, plus database and cache status",
    role: "public",
    responses: { 200: "OK" },
  },

  {
    method: "post",
    path: "/api/v1/auth/register",
    tag: "Auth",
    summary: "Create an account (creator or eventee)",
    role: "public",
    body: RegisterSchema,
    responses: {
      201: "User and token pair",
      400: "Validation error",
      409: "Email already registered",
      429: "Too many attempts",
    },
  },
  {
    method: "post",
    path: "/api/v1/auth/login",
    tag: "Auth",
    summary: "Log in",
    role: "public",
    body: LoginSchema,
    responses: {
      200: "User and token pair",
      401: "Invalid email or password",
      429: "Too many attempts",
    },
  },
  {
    method: "post",
    path: "/api/v1/auth/refresh",
    tag: "Auth",
    summary: "Rotate the refresh token",
    role: "public",
    body: RefreshSchema,
    responses: {
      200: "New token pair (the old refresh token stops working)",
      401: "Invalid, expired or reused token (reuse revokes the session)",
    },
  },
  {
    method: "post",
    path: "/api/v1/auth/logout",
    tag: "Auth",
    summary: "End this session",
    role: "public",
    body: RefreshSchema,
    responses: { 204: "Logged out" },
  },
  {
    method: "get",
    path: "/api/v1/auth/me",
    tag: "Auth",
    summary: "The current user",
    role: "user",
    responses: { 200: "Profile", 401: "Not logged in" },
  },

  {
    method: "get",
    path: "/api/v1/events",
    tag: "Events",
    summary: "Upcoming events (cached 60 s)",
    role: "public",
    query: ListEventsQuery,
    responses: { 200: "Paginated events" },
  },
  {
    method: "get",
    path: "/api/v1/events/mine",
    tag: "Events",
    summary: "The creator's own events, past and future",
    role: "creator",
    query: PaginationQuery,
    responses: { 200: "Paginated events" },
  },
  {
    method: "get",
    path: "/api/v1/events/{idOrSlug}",
    tag: "Events",
    summary: "One event by id or slug (cached 5 min)",
    role: "public",
    params: EventLookupParams,
    responses: { 200: "Event", 404: "Not found" },
  },
  {
    method: "get",
    path: "/api/v1/events/{idOrSlug}/share",
    tag: "Sharing",
    summary: "Share URL and per-platform share links",
    role: "public",
    params: EventLookupParams,
    responses: { 200: "Share links", 404: "Not found" },
  },
  {
    method: "post",
    path: "/api/v1/events",
    tag: "Events",
    summary: "Create an event",
    role: "creator",
    body: CreateEventSchema,
    description:
      "Money in kobo (250000 = ₦2,500). `startsAt` must be in the future, with a timezone. `reminderOffsetsMinutes` are the creator's default reminders (e.g. [10080, 1440] = 1 week and 1 day before).",
    responses: { 201: "Event", 400: "Validation error", 403: "Not a creator" },
  },
  {
    method: "patch",
    path: "/api/v1/events/{id}",
    tag: "Events",
    summary: "Update your event",
    role: "creator",
    params: EventIdParams,
    body: UpdateEventSchema,
    description:
      "Rescheduling moves every ticket holder's pending reminders; changing the offsets rebuilds the creator reminders.",
    responses: {
      200: "Event",
      403: "Not your event",
      409: "Capacity below tickets sold",
    },
  },
  {
    method: "delete",
    path: "/api/v1/events/{id}",
    tag: "Events",
    summary: "Delete your event (only with no sales)",
    role: "creator",
    params: EventIdParams,
    responses: { 204: "Deleted", 409: "Tickets already sold" },
  },
  {
    method: "get",
    path: "/api/v1/events/{id}/attendees",
    tag: "Events",
    summary: "Ticket holders and their check-in status",
    role: "creator",
    params: EventIdParams,
    responses: { 200: "Attendees", 403: "Not your event" },
  },

  {
    method: "post",
    path: "/api/v1/payments/checkout",
    tag: "Payments",
    summary:
      "Get a ticket: free events issue it, paid events return a Paystack URL",
    role: "eventee",
    body: CheckoutBody,
    responses: {
      201: "kind=ticket (free event)",
      200: "kind=payment with authorizationUrl",
      409: "Sold out, already have a ticket, or event started",
      502: "Paystack unavailable",
    },
  },
  {
    method: "get",
    path: "/api/v1/payments/verify",
    tag: "Payments",
    summary: "Verify a payment with Paystack and issue the ticket",
    role: "public",
    query: VerifyQuery,
    description:
      "Idempotent: safe to call any number of times, alongside the webhook.",
    responses: {
      200: "Status (and ticket on success)",
      202: "Still processing",
      404: "Unknown reference",
      409: "Paid but not fulfilled (flagged for refund)",
    },
  },
  {
    method: "post",
    path: "/api/v1/payments/webhook",
    tag: "Payments",
    summary: "Paystack webhook (charge.success)",
    role: "paystack",
    description:
      "Verifies `Paystack-Signature` (HMAC-SHA512 over `t.rawBody`, ±5 min). Unknown references are acknowledged and ignored.",
    responses: { 200: "Received", 401: "Invalid or stale signature" },
  },
  {
    method: "get",
    path: "/api/v1/payments",
    tag: "Payments",
    summary: "Payments for the creator's events, with totals",
    role: "creator",
    query: CreatorPaymentsQuery,
    responses: { 200: "Paginated payments + summary" },
  },

  {
    method: "get",
    path: "/api/v1/tickets/mine",
    tag: "Tickets",
    summary: "My tickets (with the signed QR code)",
    role: "eventee",
    responses: { 200: "Tickets" },
  },
  {
    method: "get",
    path: "/api/v1/tickets/{id}/qr",
    tag: "Tickets",
    summary: "My ticket's QR code (PNG)",
    role: "eventee",
    params: TicketIdParams,
    responses: { 200: "image/png", 404: "Not your ticket" },
  },
  {
    method: "post",
    path: "/api/v1/tickets/check-in",
    tag: "Tickets",
    summary: "Check a ticket in at the door (once)",
    role: "creator",
    body: CheckInBody,
    description:
      "`code` may be the bare code or the full check-in URL from the QR. `eventId` optionally locks scanning to one event.",
    responses: {
      200: "Admitted",
      400: "Invalid code",
      403: "Not your event",
      409: "Already used, or wrong event",
    },
  },

  {
    method: "get",
    path: "/api/v1/tickets/{id}/reminders",
    tag: "Reminders",
    summary: "Reminders for my ticket (creator defaults and mine)",
    role: "eventee",
    params: TicketIdParams,
    responses: { 200: "Reminders and mute setting" },
  },
  {
    method: "post",
    path: "/api/v1/tickets/{id}/reminders",
    tag: "Reminders",
    summary: "Add a reminder: offsetMinutes OR remindAt",
    role: "eventee",
    params: TicketIdParams,
    body: AddReminderBody,
    responses: {
      201: "Reminder",
      400: "Time passed / after the event / both fields",
      409: "Duplicate, or 5 already",
    },
  },
  {
    method: "patch",
    path: "/api/v1/tickets/{id}/reminders/settings",
    tag: "Reminders",
    summary: "Mute or unmute the creator's reminders (for me only)",
    role: "eventee",
    params: TicketIdParams,
    body: ReminderSettingsBody,
    responses: { 200: "Reminders and mute setting" },
  },
  {
    method: "delete",
    path: "/api/v1/tickets/{id}/reminders/{reminderId}",
    tag: "Reminders",
    summary: "Delete one of my reminders",
    role: "eventee",
    params: z.object({ id: ObjectIdString, reminderId: ObjectIdString }),
    responses: {
      204: "Deleted",
      404: "Not found (creator reminders can only be muted)",
    },
  },

  {
    method: "get",
    path: "/api/v1/notifications",
    tag: "Notifications",
    summary: "My latest 50 notifications (also pushed over WebSocket)",
    role: "user",
    responses: { 200: "Notifications" },
  },
  {
    method: "patch",
    path: "/api/v1/notifications/{id}/read",
    tag: "Notifications",
    summary: "Mark a notification read",
    role: "user",
    params: z.object({ id: ObjectIdString }),
    responses: { 200: "Notification", 404: "Not found" },
  },

  {
    method: "get",
    path: "/api/v1/analytics/overview",
    tag: "Analytics",
    summary: "All-time totals: tickets, attendees, unique eventees, revenue",
    role: "creator",
    responses: { 200: "Overview" },
  },
  {
    method: "get",
    path: "/api/v1/analytics/events",
    tag: "Analytics",
    summary: "One row per event, including events with no sales",
    role: "creator",
    responses: { 200: "Per-event stats" },
  },
  {
    method: "get",
    path: "/api/v1/analytics/events/{id}",
    tag: "Analytics",
    summary: "One event: stats, daily sales, hourly check-ins",
    role: "creator",
    params: EventIdParams,
    query: z.object({ tz: TimeZone }),
    responses: { 200: "Event analytics", 403: "Not your event" },
  },
];

/** Zod -> JSON Schema (the request side), tidied for display. */
function toSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, {
    io: "input",
    target: "openapi-3.0",
    unrepresentable: "any",
  }) as Record<string, unknown>;
  return stripDateTimePatterns(json);
}

/** Zod adds a huge regex to date-time strings; `format: date-time` already says it readably. */
function stripDateTimePatterns(node: unknown): Record<string, unknown> {
  if (Array.isArray(node))
    return node.map(stripDateTimePatterns) as unknown as Record<
      string,
      unknown
    >;
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (
        key === "pattern" &&
        (node as { format?: string }).format === "date-time"
      )
        continue;
      out[key] =
        typeof value === "object" ? stripDateTimePatterns(value) : value;
    }
    return out;
  }
  return node as Record<string, unknown>;
}

/** Turns a Zod object (params or query) into OpenAPI parameter entries. */
function toParameters(
  schema: z.ZodObject | undefined,
  location: "path" | "query",
) {
  if (!schema) return [];
  const json = toSchema(schema) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  return Object.entries(json.properties ?? {}).map(([name, prop]) => ({
    name,
    in: location,
    required: location === "path" || (json.required ?? []).includes(name),
    schema: prop,
  }));
}

export function buildOpenApiSpec(serverUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) {
    const secured = r.role !== "public" && r.role !== "paystack";
    paths[r.path] ??= {};
    paths[r.path]![r.method] = {
      tags: [r.tag],
      summary: r.summary,
      description: [ROLE_NOTE[r.role], r.description]
        .filter(Boolean)
        .join("\n\n"),
      ...(secured && { security: [{ bearerAuth: [] }] }),
      parameters: [
        ...toParameters(r.params, "path"),
        ...toParameters(r.query, "query"),
      ],
      ...(r.body && {
        requestBody: {
          required: true,
          content: { "application/json": { schema: toSchema(r.body) } },
        },
      }),
      responses: Object.fromEntries(
        Object.entries(r.responses).map(([code, description]) => [
          code,
          { description },
        ]),
      ),
    };
  }

  return {
    openapi: "3.0.3",
    info: {
      title: "Eventful API",
      version: "1.0.0",
      description:
        "Event ticketing: auth, events, Paystack payments, signed QR tickets and check-in, reminders, sharing and analytics.\n\n" +
        "**Auth:** call *login* or *register*, copy `data.tokens.accessToken`, click **Authorize** and paste it. Access tokens last 15 minutes.\n\n" +
        "Responses are `{ data }` on success and `{ error: { code, message, details? } }` on failure. Money is in **kobo**.\n\n" +
        "Real-time: connect Socket.IO with `auth: { token }` and listen for `notification`.",
    },
    servers: [{ url: serverUrl }],
    tags: [
      "Health",
      "Auth",
      "Events",
      "Sharing",
      "Payments",
      "Tickets",
      "Reminders",
      "Notifications",
      "Analytics",
    ].map((name) => ({ name })),
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
    },
    paths,
  };
}
