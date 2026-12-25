import { ApiError } from "./errors";

export function nowIso(): string {
  return new Date().toISOString();
}

// D1 default CURRENT_TIMESTAMP stores "YYYY-MM-DD HH:MM:SS"; app writes ISO.
// Normalize both shapes to ISO 8601 UTC for API responses.
export function toIso(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.includes("T")) return value;
  return `${value.replace(" ", "T")}Z`;
}

export function intToBool(value: number | null | undefined): boolean {
  return value === 1;
}

export function isoOffset(minutes: number, from = Date.now()): string {
  return new Date(from + minutes * 60_000).toISOString();
}

export function parseId(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new ApiError(400, "validation_error", "invalid id");
  const id = Number(raw);
  // Long digit strings pass the pattern but lose precision as numbers; reject
  // them instead of querying with a rounded id.
  if (!Number.isSafeInteger(id)) throw new ApiError(400, "validation_error", "invalid id");
  return id;
}

export function parseLimit(raw: string | undefined): number {
  if (raw === undefined) return 20;
  if (!/^\d+$/.test(raw)) throw new RangeError("limit must be an integer");
  const limit = Number(raw);
  if (limit < 1 || limit > 100) throw new RangeError("limit must be between 1 and 100");
  return limit;
}

export function normalizeTagName(name: string): string {
  return name.trim().normalize("NFKC").toLowerCase();
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const body = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${prefix}_${body}`;
}

// Latin-1 letters and signs in code point order from U+00A0.
const LATIN1_ENTITIES = (
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr " +
  "deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest " +
  "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml " +
  "ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
  "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml " +
  "eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
).split(" ");

const NAMED_ENTITIES = new Map<string, string>([
  ...LATIN1_ENTITIES.map((name, index) => [name, String.fromCodePoint(0xa0 + index)] as const),
  ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"],
  ["ndash", "–"], ["mdash", "—"], ["lsquo", "‘"], ["rsquo", "’"], ["sbquo", "‚"],
  ["ldquo", "“"], ["rdquo", "”"], ["bdquo", "„"], ["lsaquo", "‹"], ["rsaquo", "›"],
  ["hellip", "…"], ["bull", "•"], ["trade", "™"], ["euro", "€"],
  ["larr", "←"], ["uarr", "↑"], ["rarr", "→"], ["darr", "↓"],
  ["ensp", " "], ["emsp", " "], ["thinsp", " "], ["zwnj", ""], ["zwj", "\u200d"],
]);

// Decodes in one pass, so "&amp;lt;" yields "&lt;" and is not decoded twice.
// Unknown names are left as written.
export function decodeEntities(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));/gi, (match, hex?: string, dec?: string, name?: string) => {
    if (hex) return safeFromCodePoint(parseInt(hex, 16));
    if (dec) return safeFromCodePoint(parseInt(dec, 10));
    return NAMED_ENTITIES.get(name!) ?? NAMED_ENTITIES.get(name!.toLowerCase()) ?? match;
  });
}

export function htmlToText(html: string): string {
  const text = html
    .replace(/<(script|style|noscript|svg|iframe|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<img\b[^>]*\salt\s*=\s*"([^"]{4,200})"[^>]*>/gi, " $1 ")
    .replace(/<img\b[^>]*\salt\s*=\s*'([^']{4,200})'[^>]*>/gi, " $1 ")
    .replace(/<img\b[^>]*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text)
    .replace(/[ \u00a0\t\r\f\v]+/g, " ")
    .replace(/\n{2,}/g, "\n\n")
    .trim();
}

function safeFromCodePoint(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

// Strip dangerous markup while keeping basic article formatting.
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<(script|style|noscript|iframe|object|embed|template|form)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|noscript|iframe|object|embed|template|form)\b[^>]*\/?>/gi, "")
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(?:"javascript:[^"]*"|'javascript:[^']*')/gi, "");
}

export function previewFrom(text: string | null | undefined, max = 200): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return null;
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}
