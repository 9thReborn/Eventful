import { Router } from "express";
import type { PaymentGateway } from "../../lib/paystack";
import { authenticate, requireRole } from "../../middleware/auth";
import { createPaymentsController } from "./payments.controller";

/** A router *factory*: it receives the gateway and hands it to the controllers. */
export function createPaymentsRouter(gateway: PaymentGateway): Router {
  const controller = createPaymentsController(gateway);
  const router = Router();

  router.post(
    "/checkout",
    authenticate,
    requireRole("eventee"),
    controller.checkout,
  );
  router.get("/verify", controller.verify); // Paystack's callback_url (public, see the controller)
  router.get(
    "/",
    authenticate,
    requireRole("creator"),
    controller.listForCreator,
  );
  // The webhook is NOT here: it needs the raw body, so app.ts mounts it before express.json().
  return router;
}
