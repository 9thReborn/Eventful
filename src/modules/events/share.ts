import type { RequestHandler } from "express";
import { html, raw, type SafeHtml } from "../../lib/html";
import { AppError } from "../../utils/AppError";
import { eventShareUrl, type EventDto } from "./event.model";
import { getEvent } from "./events.service";

export const formatNaira = (kobo: number) =>
  kobo === 0
    ? "Free"
    : new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        maximumFractionDigits: 0,
      }).format(kobo / 100);

/** Event times are shown in Lagos time: the platform's home market. */
export const formatWhen = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  }).format(new Date(iso));

export type ShareLinks = {
  url: string;
  text: string;
  links: {
    whatsapp: string;
    x: string;
    facebook: string;
    linkedin: string;
    telegram: string;
    email: string;
  };
};

/**
 * Ready-made "share to X" links: each platform has a public URL that opens a pre-filled post.
 * Every value goes through encodeURIComponent, so a title like "Rock & Roll?" can't break out
 * of its query parameter.
 */
export function buildShareLinks(
  event: Pick<EventDto, "title" | "slug" | "startsAt" | "venue">,
): ShareLinks {
  const url = eventShareUrl(event.slug);
  const text = `${event.title}: ${formatWhen(event.startsAt)} at ${event.venue}. Get your ticket on Eventful`;
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  return {
    url,
    text,
    links: {
      whatsapp: `https://wa.me/?text=${encodeURIComponent(`${text}: ${url}`)}`,
      x: `https://twitter.com/intent/tweet?text=${t}&url=${u}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${u}`,
      linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${u}`,
      telegram: `https://t.me/share/url?url=${u}&text=${t}`,
      email: `mailto:?subject=${encodeURIComponent(event.title)}&body=${encodeURIComponent(`${text}: ${url}`)}`,
    },
  };
}

/** Shortens text for previews (platforms truncate around 200 characters anyway). */
const excerpt = (text: string, max = 200) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/**
 * The share page, rendered on the server. Link-preview crawlers (WhatsApp, X, Facebook,
 * LinkedIn, Slack) read the Open Graph <meta> tags in the HTML they download, and don't run
 * JavaScript, so the tags must be in the server's response, not added by a script later.
 *
 * Every event field is user input. The html`` tag escapes each one, in text and in attributes,
 * so a title like `"><script>alert(1)</script>` is displayed as text, never run (tested).
 */
export function renderSharePage(event: EventDto): SafeHtml {
  const share = buildShareLinks(event);
  const description = excerpt(
    `${formatWhen(event.startsAt)} · ${event.venue} · ${formatNaira(event.priceKobo)}. ${event.description}`,
  );
  const linkButton = (label: string, href: string) =>
    html`<a class="btn" href="${href}" target="_blank" rel="noopener"
      >${label}</a
    >`;

  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${event.title} · Eventful</title>
        <meta name="description" content="${description}" />
        <link rel="canonical" href="${share.url}" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Eventful" />
        <meta property="og:title" content="${event.title}" />
        <meta property="og:description" content="${description}" />
        <meta property="og:url" content="${share.url}" />
        ${event.coverImageUrl &&
        html`<meta property="og:image" content="${event.coverImageUrl}" />`}
        <meta
          name="twitter:card"
          content="${event.coverImageUrl ? "summary_large_image" : "summary"}"
        />
        <meta name="twitter:title" content="${event.title}" />
        <meta name="twitter:description" content="${description}" />
        ${event.coverImageUrl &&
        html`<meta name="twitter:image" content="${event.coverImageUrl}" />`}
        <style>
          ${raw(`body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d1d1f;background:#f6f6f7}
    main{max-width:620px;margin:0 auto;padding:24px 16px 48px}
    .cover{width:100%;max-height:320px;object-fit:cover;border-radius:12px;margin-bottom:16px}
    .card{background:#fff;border:1px solid #e3e3e6;border-radius:12px;padding:20px;margin-bottom:16px}
    h1{font-size:26px;line-height:1.2;margin:0 0 8px} .meta{color:#555;margin:2px 0}
    .price{font-size:20px;font-weight:700;margin-top:12px} .desc{white-space:pre-wrap}
    .btns{display:flex;flex-wrap:wrap;gap:8px} .btn{padding:9px 14px;border:1px solid #e3e3e6;border-radius:8px;
    color:#1d1d1f;text-decoration:none;background:#fff;font-size:15px;cursor:pointer} .primary{background:#1d1d1f;color:#fff;border-color:#1d1d1f}
    .soldout{color:#b3261e;font-weight:600}`)}
        </style>
      </head>
      <body>
        <main>
          ${event.coverImageUrl &&
          html`<img class="cover" src="${event.coverImageUrl}" alt="" />`}
          <section class="card">
            <h1>${event.title}</h1>
            <p class="meta">📅 ${formatWhen(event.startsAt)}</p>
            <p class="meta">📍 ${event.venue}</p>
            <p class="price">${formatNaira(event.priceKobo)}</p>
            ${event.isSoldOut
              ? html`<p class="soldout">Sold out</p>`
              : html`<p class="meta">${event.seatsLeft} seats left</p>`}
          </section>
          <section class="card">
            <p class="desc">${event.description}</p>
          </section>
          <section class="card">
            <p style="margin-top:0"><strong>Share this event</strong></p>
            <div class="btns">
              <button
                class="btn primary"
                type="button"
                id="share-native"
                data-url="${share.url}"
                data-title="${event.title}"
                data-text="${share.text}"
                hidden
              >
                Share…
              </button>
              <button
                class="btn"
                type="button"
                id="copy-link"
                data-url="${share.url}"
              >
                Copy link
              </button>
              ${linkButton("WhatsApp", share.links.whatsapp)}
              ${linkButton("X", share.links.x)}
              ${linkButton("Facebook", share.links.facebook)}
              ${linkButton("LinkedIn", share.links.linkedin)}
              ${linkButton("Telegram", share.links.telegram)}
              ${linkButton("Email", share.links.email)}
            </div>
          </section>
        </main>
        <script src="/share.js"></script>
      </body>
    </html>`;
}

/** GET /e/:slug: the public page people land on from a shared link. */
export const sharePage: RequestHandler = async (req, res) => {
  const slug = String(req.params.slug ?? "");
  try {
    const event = await getEvent(slug); // cached (5 min), the same as the event detail API
    res.type("html").send(renderSharePage(event).toString());
  } catch (err) {
    if (!(err instanceof AppError) || err.statusCode !== 404) throw err;
    res
      .status(404)
      .type("html")
      .send(
        html`<!doctype html><title>Event not found · Eventful</title>
          <h1>Event not found</h1>
          <p>This event may have been removed.</p>`.toString(),
      );
  }
};
