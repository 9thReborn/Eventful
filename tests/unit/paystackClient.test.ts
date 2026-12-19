import { PaystackClient } from "../../src/lib/paystack";
import { AppError } from "../../src/utils/AppError";

/**
 * Tests the real HTTP client without touching the network: we replace the global `fetch`
 * with a Jest mock and check both what we send and how we read the reply.
 */
const client = new PaystackClient("sk_test_abc", "https://api.paystack.test");

function mockFetch(status: number, body: unknown) {
  return jest
    .spyOn(global, "fetch")
    .mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
}

afterEach(() => jest.restoreAllMocks());

describe("PaystackClient", () => {
  it("initialize: sends the amount in kobo with our reference, and returns the checkout URL", async () => {
    const fetchMock = mockFetch(200, {
      status: true,
      message: "Authorization URL created",
      data: {
        authorization_url: "https://checkout.paystack.com/abc",
        access_code: "abc",
        reference: "evt_1",
      },
    });

    const result = await client.initialize({
      email: "ada@example.com",
      amountKobo: 500_000,
      reference: "evt_1",
      callbackUrl: "http://localhost:4000/api/v1/payments/verify",
      metadata: { app: "eventful" },
    });

    expect(result).toEqual({
      authorizationUrl: "https://checkout.paystack.com/abc",
      reference: "evt_1",
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.paystack.test/transaction/initialize");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer sk_test_abc",
    );
    expect(JSON.parse(init?.body as string)).toMatchObject({
      amount: 500_000,
      reference: "evt_1",
      currency: "NGN",
    });
  });

  it("verify: maps Paystack's snake_case transaction to our VerifiedTransaction", async () => {
    mockFetch(200, {
      status: true,
      message: "Verification successful",
      data: {
        reference: "evt_1",
        status: "success",
        amount: 500_000,
        currency: "NGN",
        paid_at: "2026-12-19T10:00:00.000Z",
        channel: "card",
        gateway_response: "Successful",
        extra: "ignored",
      },
    });
    expect(await client.verify("evt_1")).toEqual({
      reference: "evt_1",
      status: "success",
      amountKobo: 500_000,
      currency: "NGN",
      paidAt: "2026-12-19T10:00:00.000Z",
      channel: "card",
      gatewayResponse: "Successful",
    });
  });

  it("turns Paystack errors and malformed replies into a 502, never a crash", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    mockFetch(400, { status: false, message: "Invalid key" });
    await expect(client.verify("evt_1")).rejects.toMatchObject({
      statusCode: 502,
    });

    mockFetch(200, {
      status: true,
      message: "ok",
      data: { unexpected: "shape" },
    });
    await expect(client.verify("evt_1")).rejects.toBeInstanceOf(AppError);
    expect(spy).toHaveBeenCalled();
  });
});
