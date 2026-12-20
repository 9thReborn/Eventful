import { createHmac, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { env } from "../config/env";

/**
 * What goes INSIDE a ticket's QR code: "EVT1.<ticketId>.<signature>".
 *
 * Why sign it instead of just encoding the ticket id? An id is easy to copy or guess, and
 * anyone could print a QR for someone else's ticket. The HMAC signature can only be made with
 * QR_SIGNING_SECRET, which only the server has, so a scanner can tell a genuine code from a
 * forged one before even touching the database. Check-in (step 5) still checks the database
 * too, to catch codes that were already scanned.
 *
 * The code is derived from the ticket id, not stored, so nothing extra lives in the DB.
 */
const VERSION = "EVT1"; // lets us change the format later and still read old tickets

function sign(ticketId: string): string {
  // 32 bytes of HMAC-SHA256 in base64url (43 chars): short enough to keep the QR simple to scan.
  return createHmac("sha256", env.QR_SIGNING_SECRET)
    .update(`${VERSION}.${ticketId}`)
    .digest("base64url");
}

export function createTicketCode(ticketId: string): string {
  return `${VERSION}.${ticketId}.${sign(ticketId)}`;
}

/** Another discriminated union: callers must check `ok` before they can read `ticketId`. */
export type TicketCodeCheck = { ok: true; ticketId: string } | { ok: false };

export function parseTicketCode(code: string): TicketCodeCheck {
  const [version, ticketId, signature, ...extra] = code.trim().split(".");
  if (version !== VERSION || !ticketId || !signature || extra.length > 0)
    return { ok: false };
  if (!/^[a-f\d]{24}$/i.test(ticketId)) return { ok: false };

  const expected = Buffer.from(sign(ticketId));
  const given = Buffer.from(signature);
  const valid =
    expected.length === given.length && timingSafeEqual(expected, given);
  return valid ? { ok: true, ticketId } : { ok: false };
}

/**
 * What the QR actually holds: a link to the check-in page with the signed code in the query
 * string. Any phone camera opens a link, so door staff need no special app. The URL is only
 * a wrapper: security still comes from the signature inside `code` plus the server's checks,
 * and a stranger who scans it just gets a page asking for the event creator's login.
 */
export function ticketCheckinUrl(code: string): string {
  const url = new URL("/checkin", env.APP_BASE_URL);
  url.searchParams.set("code", code);
  return url.toString();
}

/**
 * Accepts what a scanner might hand us: the bare code ("EVT1....") or the whole check-in URL.
 * Returns the bare code, or null if there's nothing usable.
 */
export function extractTicketCode(input: string): string | null {
  const text = input.trim();
  if (!/^https?:\/\//i.test(text)) return text || null;
  try {
    return new URL(text).searchParams.get("code");
  } catch {
    return null;
  }
}

/** Renders the code as a PNG. Generated on request, never stored. */
export function ticketQrPng(code: string): Promise<Buffer> {
  // Error correction "M" survives ~15% damage (a scratched screen, a bad print).
  return QRCode.toBuffer(code, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 512,
  });
}
