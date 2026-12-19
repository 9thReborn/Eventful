import { z } from "zod";
import { AppError } from "../utils/AppError";

/**
 * What the app needs from a payment provider, and nothing more. Services depend on this
 * interface; PaystackClient below is the real implementation, and tests pass a fake one
 * (tests/helpers/paystack.ts). Same idea as the Cache interface in step 3.
 */
export interface PaymentGateway {
  initialize(params: InitializeParams): Promise<InitializeResult>;
  verify(reference: string): Promise<VerifiedTransaction>;
}

export interface InitializeParams {
  email: string;
  amountKobo: number;
  reference: string;
  callbackUrl: string;
  metadata: Record<string, string>;
}

export interface InitializeResult {
  authorizationUrl: string;
  reference: string;
}

/** A transaction as our code sees it, whether it came from the verify API or a webhook. */
export interface VerifiedTransaction {
  reference: string;
  /** Paystack's transaction status: "success", "failed", "abandoned", "ongoing", ... */
  status: string;
  amountKobo: number;
  currency: string;
  paidAt: string | null;
  channel: string | null;
  gatewayResponse: string | null;
}

/**
 * The transaction object Paystack sends, in both the verify response and a charge.success
 * webhook. We only list the fields we use; Zod ignores the rest.
 */
export const PaystackTransactionSchema = z.object({
  reference: z.string(),
  status: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  paid_at: z.string().nullish(),
  channel: z.string().nullish(),
  gateway_response: z.string().nullish(),
});

export function toVerifiedTransaction(
  t: z.infer<typeof PaystackTransactionSchema>,
): VerifiedTransaction {
  return {
    reference: t.reference,
    status: t.status,
    amountKobo: t.amount,
    currency: t.currency,
    paidAt: t.paid_at ?? null,
    channel: t.channel ?? null,
    gatewayResponse: t.gateway_response ?? null,
  };
}

const InitializeDataSchema = z.object({
  authorization_url: z.url(),
  reference: z.string(),
});

export class PaystackClient implements PaymentGateway {
  constructor(
    private readonly secretKey: string,
    private readonly baseUrl: string,
  ) {}

  /**
   * Every Paystack response is wrapped as { status, message, data }. This one generic method
   * handles the HTTP call, the wrapper and the errors; the caller passes a Zod schema for `data`.
   * `T` is inferred FROM the schema, so the return type always matches what was validated.
   *
   * Note: the top-level `status` only says the API call worked. Whether the *payment* succeeded
   * is in data.status, a separate field.
   */
  private async request<T>(
    path: string,
    dataSchema: z.ZodType<T>,
    init?: RequestInit,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          "Content-Type": "application/json",
          ...init?.headers,
        },
        // Don't let a slow provider hold our request (and its user) forever.
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      console.error(`Paystack ${path} unreachable:`, (err as Error).message);
      throw AppError.badGateway();
    }

    const json: unknown = await response.json().catch(() => null);
    const envelope = z
      .object({ status: z.boolean(), message: z.string(), data: dataSchema })
      .safeParse(json);
    if (!response.ok || !envelope.success || !envelope.data.status) {
      console.error(
        `Paystack ${path} failed: HTTP ${response.status}`,
        JSON.stringify(json)?.slice(0, 300),
      );
      throw AppError.badGateway();
    }
    return envelope.data.data;
  }

  async initialize(params: InitializeParams): Promise<InitializeResult> {
    const data = await this.request(
      "/transaction/initialize",
      InitializeDataSchema,
      {
        method: "POST",
        body: JSON.stringify({
          email: params.email,
          amount: params.amountKobo, // Paystack takes the smallest unit (kobo): no conversion needed
          currency: "NGN",
          reference: params.reference,
          callback_url: params.callbackUrl,
          metadata: params.metadata,
        }),
      },
    );
    return {
      authorizationUrl: data.authorization_url,
      reference: data.reference,
    };
  }

  async verify(reference: string): Promise<VerifiedTransaction> {
    const data = await this.request(
      `/transaction/verify/${encodeURIComponent(reference)}`,
      PaystackTransactionSchema,
    );
    return toVerifiedTransaction(data);
  }
}
