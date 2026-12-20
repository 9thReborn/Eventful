import {
  createTicketCode,
  extractTicketCode,
  parseTicketCode,
  ticketCheckinUrl,
  ticketQrPng,
} from "../../src/lib/qr";

const ticketId = "64b7f0f0f0f0f0f0f0f0f0f0";

describe("ticket QR codes", () => {
  it("round-trips: a code we issued parses back to its ticket id", () => {
    const code = createTicketCode(ticketId);
    expect(code).toMatch(/^EVT1\.[a-f\d]{24}\.[\w-]{43}$/);
    expect(parseTicketCode(code)).toEqual({ ok: true, ticketId });
  });

  it("rejects a code whose ticket id was swapped (signature no longer matches)", () => {
    const forged = createTicketCode(ticketId).replace(
      ticketId,
      "64b7f0f0f0f0f0f0f0f0f0f1",
    );
    expect(parseTicketCode(forged)).toEqual({ ok: false });
  });

  it("rejects junk", () => {
    for (const junk of [
      "",
      "hello",
      "EVT1.x.y",
      `EVT2.${ticketId}.abc`,
      `${createTicketCode(ticketId)}.extra`,
    ]) {
      expect(parseTicketCode(junk)).toEqual({ ok: false });
    }
  });

  it("wraps the code in a check-in URL (what the QR holds), and gets it back out", () => {
    const code = createTicketCode(ticketId);
    const url = ticketCheckinUrl(code);
   expect(url).toBe(
     `http://localhost:4000/checkin?code=${encodeURIComponent(code)}`,
   );
    expect(extractTicketCode(url)).toBe(code); // scanned URL
    expect(extractTicketCode(`  ${code} `)).toBe(code); // pasted bare code
    expect(extractTicketCode("https://example.com/no-code-here")).toBeNull();
  });

  it("renders a PNG image", async () => {
    const png = await ticketQrPng(createTicketCode(ticketId));
    expect(png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ); // PNG signature
  });
});
