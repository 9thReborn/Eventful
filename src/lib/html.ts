/**
 * Safe HTML templating, with no template engine.
 *
 * Why a class and not a "branded string" type (string & { __brand })? A brand exists only at
 * compile time. At runtime every string is just a string, so the template function couldn't
 * tell your markup from a user's text. A class gives us both checks:
 *  - Compile time: the private field makes TypeScript compare SafeHtml *nominally* (the same
 *    rule as Notifier in step 6), so a plain string can never be passed where SafeHtml is needed.
 *  - Runtime: `value instanceof SafeHtml` reliably tells markup from text.
 * The only ways to make one are the `html` tag (escapes everything interpolated) and `raw()`
 * (an explicit, greppable "I wrote this markup myself").
 */
export class SafeHtml {
  readonly #markup: string; // `#` = a real private field, enforced at runtime too
  constructor(markup: string) {
    this.#markup = markup;
  }
  toString(): string {
    return this.#markup;
  }
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes text for HTML content AND attribute values (quotes included). */
export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

/** Marks markup you wrote yourself as safe. Never pass user input to this. */
export function raw(markup: string): SafeHtml {
  return new SafeHtml(markup);
}

/**
 * A *tagged template literal*: html`<h1>${title}</h1>` calls this function with the literal
 * parts (`strings`) and the interpolated values separately, so we choose how each value is
 * inserted. Plain values are escaped; SafeHtml (e.g. from a nested html`` call) is inserted as
 * is; arrays are rendered item by item (handy for lists); null, undefined and false render
 * nothing (handy for `${cond && html`...`}`). Escaping is the default, not something to remember.
 */
export function html(
  strings: TemplateStringsArray,
  ...values: unknown[]
): SafeHtml {
  let out = strings[0] ?? "";
  values.forEach((value, i) => {
    out += render(value) + (strings[i + 1] ?? "");
  });
  return new SafeHtml(out);
}

function render(value: unknown): string {
  if (value == null || value === false) return "";
  if (value instanceof SafeHtml) return value.toString();
  if (Array.isArray(value)) return value.map(render).join("");
  return escapeHtml(value);
}
