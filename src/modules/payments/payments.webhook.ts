import type { RequestHandler } from "express";
import { z } from "zod";
import { env } from "../../config/env";
import {
  PaystackTransactionSchema,
  toVerifiedTransaction,
} from "../../lib/paystack";
import {
  verifyLegacySignature,
  verifyPaystackSignature,
} from "../../lib/paystackSignature";
import { AppError } from "../../utils/AppError";
import { fulfill } from "./payments.service";

const WebhookEnvelope = z.object({ event: z.string(), data: z.unknown() });

/**
 * POST /api/v1/payments/webhook. Mounted in app.ts with express.raw(), so req.body is a Buffer
 * holding the exact bytes Paystack signed (see lib/paystackSignature.ts for why that matters).
 *
 * Process-then-acknowledge: we do the work and only then reply 200. If processing throws, we
 * reply 500 and Paystack retries (hourly, for 10 hours in test mode): free retries. Replying
 * 200 first would lose that. It's safe because fulfill() is fast (a few DB writes, well inside
 * Paystack's 30 s timeout) and idempotent (a retry never creates a second ticket).
 */
export const paystackWebhook: RequestHandler = async (req, res) => {
  const rawBody: unknown = req.body;
  if (!Buffer.isBuffer(rawBody))
    throw AppError.badRequest("Expected a raw JSON body");

  const check = env.PAYSTACK_WEBHOOK_SECRET
    ? verifyPaystackSignature(
        rawBody,
        req.header("paystack-signature"),
        env.PAYSTACK_WEBHOOK_SECRET,
      )
    : verifyLegacySignature(
        rawBody,
        req.header("x-paystack-signature"),
        env.PAYSTACK_SECRET_KEY,
      );
  if (!check.ok) {
    // `check.reason` only exists because `ok` is false: narrowing on the discriminant.
    console.warn(`Rejected Paystack webhook: ${check.reason}`);
    throw AppError.unauthorized("Invalid webhook signature");
  }

  // Signature verified, so the body is genuinely from Paystack. Now parse it.
  const envelope = WebhookEnvelope.safeParse(
    JSON.parse(rawBody.toString("utf8")),
  );
  if (!envelope.success)
    throw AppError.badRequest("Unrecognised webhook payload");

  // Other events (transfers, refunds, ...) aren't ours to handle: acknowledge so they stop retrying.
  if (envelope.data.event === "charge.success") {
    const tx = PaystackTransactionSchema.parse(envelope.data.data);
    const outcome = await fulfill(toVerifiedTransaction(tx));
    if (outcome.kind !== "unknown_reference") {
      console.log(`Paystack webhook ${tx.reference}: ${outcome.kind}`);
    }
  }
  res.json({ received: true });
};
