import { BrevoMailer, ConsoleMailer, createMailer } from "../../src/lib/mailer";
import { describeTimeUntil } from "../../src/modules/reminders/reminders.service";

afterEach(() => jest.restoreAllMocks());

describe("mailer", () => {
  it("falls back to printing emails when no provider is configured (as in tests)", () => {
    expect(createMailer()).toBeInstanceOf(ConsoleMailer);
  });

  it("BrevoMailer posts to Brevo's API with the key, sender and text", async () => {
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ messageId: "<abc@brevo>" }), {
          status: 201,
        }),
      );
    const mailer = new BrevoMailer("xkeysib-test", {
      email: "no-reply@eventful.test",
      name: "Eventful",
    });

    const result = await mailer.send({
      to: "ada@example.com",
      subject: "Hi",
      text: "Body",
    });

    expect(result).toEqual({ provider: "brevo", messageId: "<abc@brevo>" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect((init?.headers as Record<string, string>)["api-key"]).toBe(
      "xkeysib-test",
    );
    expect(JSON.parse(init?.body as string)).toEqual({
      sender: { email: "no-reply@eventful.test", name: "Eventful" },
      to: [{ email: "ada@example.com" }],
      subject: "Hi",
      textContent: "Body",
    });
  });

  it("BrevoMailer throws on an error response (so the caller can log it)", async () => {
    jest
      .spyOn(global, "fetch")
      .mockResolvedValue(new Response("bad key", { status: 401 }));
    const mailer = new BrevoMailer("wrong", {
      email: "x@eventful.test",
      name: "Eventful",
    });
    await expect(
      mailer.send({ to: "a@b.co", subject: "s", text: "t" }),
    ).rejects.toThrow(/401/);
  });
});

describe("describeTimeUntil (reminder wording)", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  it.each([
    [7 * 24 * 60, "in 7 days"],
    [24 * 60, "in 24 hours"],
    [120, "in 2 hours"],
    [45, "in 45 minutes"],
    [1, "in 1 minute"],
  ])("%i minutes -> %s", (minutes, expected) => {
    expect(describeTimeUntil(at(minutes), now)).toBe(expected);
  });
});
