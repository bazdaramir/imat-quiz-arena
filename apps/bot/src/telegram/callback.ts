import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed callback data (§4.3). Format: `<kind>:<shortId>[:<q>:<opt>]:<mac>`, mac = first 8 bytes of
 * HMAC-SHA256(secret, payload) in base64url (11 chars). Always ≤ 64 bytes.
 *   a = answer, r = ready, l = leave, s = start, c = cancel, p = play again,
 *   m = commit an import preview, x = discard an import preview (id = numeric import id)
 */
export type CallbackKind = "a" | "r" | "l" | "s" | "c" | "p" | "m" | "x";

export type CallbackData =
  | { kind: "a"; shortId: string; qIndex: number; optionIndex: number }
  | { kind: Exclude<CallbackKind, "a">; shortId: string };

const SHORT_ID_RE = /^[A-Za-z0-9]{6,12}$/;
const IMPORT_ID_RE = /^\d{1,12}$/;

function mac(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest().subarray(0, 8).toString("base64url");
}

export function signCallback(secret: string, data: CallbackData): string {
  const payload =
    data.kind === "a"
      ? `a:${data.shortId}:${data.qIndex}:${data.optionIndex}`
      : `${data.kind}:${data.shortId}`;
  const out = `${payload}:${mac(secret, payload)}`;
  if (Buffer.byteLength(out) > 64) throw new Error("callback data too long");
  return out;
}

export function verifyCallback(secret: string, raw: string): CallbackData | null {
  if (Buffer.byteLength(raw) > 64) return null;
  const parts = raw.split(":");
  const given = parts.pop();
  if (!given || parts.length < 2) return null;
  const payload = parts.join(":");
  const expected = mac(secret, payload);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const [kind, shortId, q, opt] = parts;
  if (kind === "m" || kind === "x") {
    return parts.length === 2 && shortId && IMPORT_ID_RE.test(shortId) ? { kind, shortId } : null;
  }
  if (!shortId || !SHORT_ID_RE.test(shortId)) return null;
  if (kind === "a") {
    if (parts.length !== 4 || !/^\d{1,2}$/.test(q ?? "") || !/^\d$/.test(opt ?? "")) return null;
    return { kind, shortId, qIndex: Number(q), optionIndex: Number(opt) };
  }
  if (parts.length !== 2) return null;
  if (kind === "r" || kind === "l" || kind === "s" || kind === "c" || kind === "p") return { kind, shortId };
  return null;
}
