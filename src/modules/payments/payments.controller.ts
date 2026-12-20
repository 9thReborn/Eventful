import type { Response } from "express";
import { z } from "zod";
import type { PaymentGateway } from "../../lib/paystack";
import { getAuthUser } from "../../middleware/auth";
import { validated } from "../../middleware/validate";
import type { ApiSuccess } from "../../types/api";
import { ObjectIdString, PaginationQuery } from "../events/events.schemas";
import { PAYMENT_STATUSES } from "./payment.model";
import * as payments from "./payments.service";

/**
 * Maps every FulfillmentOutcome to an HTTP response.
 *
 * The `default` branch is an *exhaustiveness check*. By then TS has narrowed `outcome` through
 * every case, so its type is `never` ("no possible value"). If someone later adds a new kind to
 * FulfillmentOutcome and forgets to handle it here, `outcome` is no longer `never`, and the
 * assignment below becomes a compile error, pointing straight at the missing case.
 */
function sendOutcome(
  res: Response,
  outcome: payments.FulfillmentOutcome,
): void {
  switch (outcome.kind) {
    case "issued":
    case "already_issued":
      res.json({ data: { status: "success", ticket: outcome.ticket } });
      return;
    case "not_successful":
      res.json({ data: { status: outcome.status } });
      return;
    case "in_progress":
      res.status(202).json({ data: { status: "processing" } });
      return;
    case "rejected":
      res.status(409).json({
        error: {
          code: "PAYMENT_NOT_FULFILLED",
          message:
            outcome.reason === "amount_mismatch"
              ? "The amount paid does not match the ticket price"
              : "Payment received but no ticket could be issued; it has been flagged for a refund",
          details: { reason: outcome.reason },
        },
      });
      return;
    case "unknown_reference":
      res
        .status(404)
        .json({
          error: { code: "NOT_FOUND", message: "Unknown payment reference" },
        });
      return;
    default: {
      const unreachable: never = outcome;
      throw new Error(`Unhandled outcome: ${JSON.stringify(unreachable)}`);
    }
  }
}

/**
 * The payments controllers need the payment gateway, so they're built by a function that
 * receives it, instead of importing a global. app.ts passes the real Paystack client; tests
 * pass a fake. This is *dependency injection*, and createApp() is the one place where the
 * real pieces get wired together.
 */
// Exported so the OpenAPI spec (src/docs/openapi.ts) documents exactly what's validated.
export const CheckoutBody = z.object({ eventId: ObjectIdString });
export const VerifyQuery = z.object({
  reference: z.string().trim().min(1).max(100),
});
export const CreatorPaymentsQuery = PaginationQuery.extend({
  eventId: ObjectIdString.optional(),
  status: z.enum(PAYMENT_STATUSES).optional(),
});

export function createPaymentsController(gateway: PaymentGateway) {
  return {
    checkout: validated({ body: CheckoutBody }, async (req, res) => {
      const result = await payments.checkout(
        gateway,
        getAuthUser(req).id,
        req.valid.body.eventId,
      );
      const body: ApiSuccess<payments.CheckoutResult> = { data: result };
      // 201: a ticket was created. 200: a checkout page was created for the user to pay on.
      res.status(result.kind === "ticket" ? 201 : 200).json(body);
    }),

    // Public on purpose: Paystack redirects the payer's browser here (no token), and the call
    // only asks Paystack for the truth about a reference we issued. It reveals no personal data.
    verify: validated({ query: VerifyQuery }, async (req, res) => {
      sendOutcome(
        res,
        await payments.verifyAndFulfill(gateway, req.valid.query.reference),
      );
    }),

    listForCreator: validated(
      { query: CreatorPaymentsQuery },
      async (req, res) => {
        const body: ApiSuccess<payments.CreatorPayments> = {
          data: await payments.listCreatorPayments(
            getAuthUser(req).id,
            req.valid.query,
          ),
        };
        res.json(body);
      },
    ),
  };
}
