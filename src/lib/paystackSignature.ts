import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The result of checking a webhook signature, as a *discriminated union*: every variant has
 * an `ok` field with a literal type. Checking `if (!result.ok)` narrows the type, so inside
 * that branch TS knows `result.reason` exists, and in the other branch it knows it doesn't.
 * Better than a bare boolean: when a webhook is rejected, the logs say why.
 */
export type SignatureCheck =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "missing_header"
        | "malformed_header"
        | "stale_timestamp"
        | "mismatch";
    };

const TOLERANCE_SECONDS = 300; // Paystack's documented window

/** Constant-time comparison of two hex strings (see lib/password.ts for why it matters). */
function hexEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * Verifies the `Paystack-Signature` header (`t=<unix seconds>,v1=<key id>:<signature>`):
 *  1. `t` must be within 5 minutes of now. The signature covers `t`, so a captured webhook
 *     can't be replayed later.
 *  2. signature = HMAC-SHA512 over `${t}.${rawBody}`, keyed with the whole whsec_ secret.
 *  3. Any `v1` may match: during a secret rotation Paystack sends one per secret.
 * It must be the RAW body: re-serialising parsed JSON can change spacing or key order, and
 * the signature would no longer match.
 */
export function verifyPaystackSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): SignatureCheck {
  if (!header) return { ok: false, reason: "missing_header" };

  let timestamp: string | undefined;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, ...rest] = part.trim().split("=");
    const value = rest.join("=");
    if (key === "t") timestamp = value;
    if (key === "v1") {
      const colon = value.indexOf(":"); // "<key id>:<signature>", split on the FIRST colon
      if (colon > 0) signatures.push(value.slice(colon + 1));
    }
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) {
    return { ok: false, reason: "malformed_header" };
  }
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) {
    return { ok: false, reason: "stale_timestamp" };
  }

  const expected = createHmac("sha512", secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");
  return signatures.some((s) => hexEqual(s, expected))
    ? { ok: true }
    : { ok: false, reason: "mismatch" };
}

/**
 * The deprecated `X-Paystack-Signature`: HMAC-SHA512 of the raw body, keyed with the API
 * secret key, with no timestamp (so no replay protection). Used only when no whsec_ secret
 * is configured.
 */
export function verifyLegacySignature(
  rawBody: Buffer,
  header: string | undefined,
  secretKey: string,
): SignatureCheck {
  if (!header) return { ok: false, reason: "missing_header" };
  const expected = createHmac("sha512", secretKey)
    .update(rawBody)
    .digest("hex");
  return hexEqual(header, expected)
    ? { ok: true }
    : { ok: false, reason: "mismatch" };
}
