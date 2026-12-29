import { errors } from "./errors";

export interface ArticleCursor {
  // sort timestamp of the last row (null only for published_at_desc null-tail)
  ts: string | null;
  id: number;
  // effective is_read (0/1) of the last row — unread articles sort first
  r: number;
}

function b64urlEncode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

// The cursor only says where the next page starts. It is not signed: queries bind its
// values and always filter by the signed-in user, so a forged one reveals nothing more.
export function encodeCursor(sort: string, cursor: ArticleCursor, readOrder = "unread_first"): string {
  const payload = JSON.stringify({ s: sort, o: readOrder, ts: cursor.ts, id: cursor.id, r: cursor.r });
  return b64urlEncode(new TextEncoder().encode(payload));
}

export function decodeCursor(sort: string, raw: string, readOrder = "unread_first"): ArticleCursor {
  let parsed: { s?: unknown; o?: unknown; ts?: unknown; id?: unknown; r?: unknown } | null;
  try {
    // Cursors issued before 2026-12-28 end with ".<signature>", which is ignored.
    parsed = JSON.parse(new TextDecoder().decode(b64urlDecode(raw.split(".")[0]!)));
  } catch {
    throw errors.invalidCursor();
  }
  const ts = parsed?.ts ?? null;
  const id = parsed?.id;
  const r = parsed?.r;
  if (
    parsed?.s !== sort || (parsed.o ?? "unread_first") !== readOrder
    || (ts !== null && (typeof ts !== "string" || Number.isNaN(Date.parse(ts))))
    || typeof id !== "number" || !Number.isSafeInteger(id)
    || (r !== 0 && r !== 1)
  ) {
    throw errors.invalidCursor();
  }
  return { ts, id, r };
}
