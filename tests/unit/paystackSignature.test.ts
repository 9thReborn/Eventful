import { createHmac } from "node:crypto";
import {
  verifyLegacySignature,
  verifyPaystackSignature,
} from "../../src/lib/paystackSignature";
import { signWebhook } from "../helpers/paystack";

const secret = "whsec_unit_test_secret";
const body = '{"event":"charge.success","data":{"reference":"evt_1"}}';
const raw = Buffer.from(body);
const now = 1_760_000_000;

describe("verifyPaystackSignature (Paystack-Signature header)", () => {
  it("accepts a correctly signed, fresh webhook", () => {
    expect(
      verifyPaystackSignature(raw, signWebhook(body, secret, now), secret, now),
    ).toEqual({ ok: true });
  });

  it("rejects a body changed after signing", () => {
    const header = signWebhook(body, secret, now);
    const tampered = Buffer.from(body.replace("evt_1", "evt_2"));
    expect(verifyPaystackSignature(tampered, header, secret, now)).toEqual({
      ok: false,
      reason: "mismatch",
    });
  });

  it("rejects a replayed webhook older than 5 minutes", () => {
    const header = signWebhook(body, secret, now - 301);
    expect(verifyPaystackSignature(raw, header, secret, now)).toEqual({
      ok: false,
      reason: "stale_timestamp",
    });
  });

  it("rejects a signature made with a different secret", () => {
    const header = signWebhook(body, "whsec_someone_else", now);
    expect(verifyPaystackSignature(raw, header, secret, now).ok).toBe(false);
  });

  it("accepts either signature during a secret rotation (two v1 entries)", () => {
    const oldSig = signWebhook(body, "whsec_old_secret", now).split("v1=")[1];
    const newSig = signWebhook(body, secret, now).split("v1=")[1];
    const header = `t=${now},v1=${oldSig},v1=${newSig}`;
    expect(verifyPaystackSignature(raw, header, secret, now)).toEqual({
      ok: true,
    });
  });

  it("explains missing and malformed headers", () => {
    expect(verifyPaystackSignature(raw, undefined, secret, now)).toEqual({
      ok: false,
      reason: "missing_header",
    });
    expect(verifyPaystackSignature(raw, "garbage", secret, now)).toEqual({
      ok: false,
      reason: "malformed_header",
    });
  });
});

describe("verifyLegacySignature (deprecated X-Paystack-Signature)", () => {
  it("checks an HMAC-SHA512 of the raw body keyed with the secret key", () => {
    const key = "sk_test_legacy";
    const header = createHmac("sha512", key).update(body).digest("hex");
    expect(verifyLegacySignature(raw, header, key)).toEqual({ ok: true });
    expect(verifyLegacySignature(Buffer.from(body + " "), header, key).ok).toBe(
      false,
    );
  });
});
