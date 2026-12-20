import { escapeHtml, html, raw, SafeHtml } from "../../src/lib/html";
import { buildShareLinks, formatNaira } from "../../src/modules/events/share";

describe("html`` tagged template", () => {
  it("escapes interpolated values in text and attributes", () => {
    const title = `"><script>alert(1)</script>`;
    const out = html`<h1 title="${title}">${title}</h1>`.toString();
    expect(out).toBe(
      `<h1 title="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;">&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</h1>`,
    );
    expect(out).not.toContain("<script>");
  });

  it("inserts nested html`` and raw() as-is, renders arrays, and skips null/false", () => {
    const items = ["a&b", "c"].map((x) => html`<li>${x}</li>`);
    // prettier-ignore
    const out = html`<ul>${items}</ul>${false}${null}${raw("<hr>")}`.toString();
    // Whitespace between tags is ignored, so a formatter re-wrapping the template can't break this.
    expect(out.replace(/>\s+</g, "><").trim()).toBe(
      "<ul><li>a&amp;b</li><li>c</li></ul><hr>",
    );
  });

  it("does not trust a plain string that merely looks like markup", () => {
    const userInput = "<b>hi</b>";
    expect(html`${userInput}`.toString()).toBe("&lt;b&gt;hi&lt;/b&gt;");
    expect(html`${raw(userInput)}`).toBeInstanceOf(SafeHtml);
  });

  it("escapes all five special characters", () => {
    expect(escapeHtml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &#39;");
  });
});

// Type-level test (checked by `npm run typecheck`): a plain string is not SafeHtml.
// @ts-expect-error: SafeHtml is nominal (private field), so a string can't pretend to be one
const notSafe: SafeHtml = "<script>";
void notSafe;

describe("share links", () => {
  const event = {
    title: "Rock & Roll?",
    slug: "rock-roll-abc123",
    startsAt: "2026-12-28T17:00:00.000Z",
    venue: "Eko Hotel",
  };

  it("builds a share URL and encodes every value so it can't break the query string", () => {
    const share = buildShareLinks(event);
    expect(share.url).toBe("http://localhost:4000/e/rock-roll-abc123");
    expect(share.links.x).toContain(`url=${encodeURIComponent(share.url)}`);
    expect(share.links.x).toContain("Rock%20%26%20Roll%3F"); // & and ? encoded
    expect(share.links.facebook).toBe(
      `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(share.url)}`,
    );
    expect(
      decodeURIComponent(share.links.whatsapp.split("text=")[1]!),
    ).toContain(share.url);
  });

  it("formats kobo as naira", () => {
    expect(formatNaira(0)).toBe("Free");
    expect(formatNaira(250_000)).toMatch(/2,500/);
  });
});
