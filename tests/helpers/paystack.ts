import { createHmac } from "node:crypto";
import type {
  InitializeParams,
  InitializeResult,
  PaymentGateway,
  VerifiedTransaction,
} from "../../src/lib/paystack";
import { AppError } from "../../src/utils/AppError";

/**
 * A stand-in for Paystack. `implements PaymentGateway` makes the compiler check it has exactly
 * the methods the app expects, so the fake can't drift from the real client's shape.
 */
export class FakeGateway implements PaymentGateway {
  initialized: InitializeParams[] = [];
  private transactions = new Map<string, VerifiedTransaction>();

  async initialize(params: InitializeParams): Promise<InitializeResult> {
    this.initialized.push(params);
    return {
      authorizationUrl: `https://checkout.paystack.test/${params.reference}`,
      reference: params.reference,
    };
  }

  async verify(reference: string): Promise<VerifiedTransaction> {
    const tx = this.transactions.get(reference);
    if (!tx) throw AppError.badGateway();
    return tx;
  }

  /** Simulates the payer completing (or failing) payment on Paystack's page. */
  setTransaction(
    reference: string,
    amountKobo: number,
    status = "success",
  ): void {
    this.transactions.set(reference, {
      reference,
      status,
      amountKobo,
      currency: "NGN",
      paidAt: status === "success" ? new Date().toISOString() : null,
      channel: "card",
      gatewayResponse: status === "success" ? "Successful" : "Declined",
    });
  }
}

/** Builds a charge.success webhook body like Paystack's. */
export function chargeSuccessBody(
  reference: string,
  amountKobo: number,
): string {
  return JSON.stringify({
    event: "charge.success",
    data: {
      reference,
      status: "success",
      amount: amountKobo,
      currency: "NGN",
      paid_at: new Date().toISOString(),
      channel: "card",
      gateway_response: "Successful",
    },
  });
}

/**
 * Signs a body exactly as Paystack documents for `Paystack-Signature`. Written independently of
 * src/lib/paystackSignature.ts on purpose: if the test reused the code under test, a bug in the
 * signing logic would be repeated here and hidden.
 */
export function signWebhook(
  body: string,
  secret: string,
  t = Math.floor(Date.now() / 1000),
): string {
  const sig = createHmac("sha512", secret).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=whk_test:${sig}`;
}
