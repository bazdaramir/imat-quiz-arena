import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { isIP } from "node:net";

/**
 * SSRF-safe HTTPS download for admin-supplied image URLs:
 * - https only, default port only;
 * - every resolved address is checked *at connect time* (custom `lookup`), so DNS rebinding cannot
 *   reach private, loopback, link-local, CGNAT, multicast or reserved ranges;
 * - up to 3 redirects, each re-checked; size and time limits.
 */
export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, p) => (acc << 8) + Number(p), 0) >>> 0;
}

const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

export function isBlockedAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const n = v4ToInt(ip);
    return V4_BLOCKED.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (v4ToInt(base) & mask);
    });
  }
  if (kind === 6) {
    const lower = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isBlockedAddress(mapped[1]!);
    return (
      lower === "::" ||
      lower === "::1" ||
      /^f[cd]/.test(lower) || // unique local fc00::/7
      /^fe[89ab]/.test(lower) || // link-local fe80::/10
      /^ff/.test(lower) || // multicast
      lower.startsWith("2001:db8") || // documentation
      lower.startsWith("64:ff9b") // NAT64
    );
  }
  return true;
}

function guardedLookup(
  hostname: string,
  options: object,
  cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
): void {
  dnsLookup(hostname, { all: true }, (err, addresses) => {
    if (err) return cb(err, "", 0);
    const list = addresses as LookupAddress[];
    const bad = list.find((a) => isBlockedAddress(a.address));
    if (bad || list.length === 0) return cb(new UnsafeUrlError(`blocked address for ${hostname}`), "", 0);
    if ((options as { all?: boolean }).all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
}

export interface SafeFetchResult {
  bytes: Buffer;
  contentType: string;
}

export function safeFetch(
  url: string,
  opts: { maxBytes?: number; timeoutMs?: number; maxRedirects?: number } = {},
): Promise<SafeFetchResult> {
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const go = (target: string, redirectsLeft: number): Promise<SafeFetchResult> =>
    new Promise((resolve, reject) => {
      let u: URL;
      try {
        u = new URL(target);
      } catch {
        return reject(new UnsafeUrlError("invalid URL"));
      }
      if (u.protocol !== "https:") return reject(new UnsafeUrlError("only https:// URLs are allowed"));
      if (u.port && u.port !== "443") return reject(new UnsafeUrlError("non-standard ports are not allowed"));
      if (u.username || u.password) return reject(new UnsafeUrlError("credentials in URLs are not allowed"));
      if (isIP(u.hostname.replace(/^\[|\]$/g, "")) && isBlockedAddress(u.hostname.replace(/^\[|\]$/g, ""))) {
        return reject(new UnsafeUrlError("blocked address"));
      }
      const req = request(
        u,
        {
          method: "GET",
          lookup: guardedLookup,
          timeout: timeoutMs,
          headers: { "user-agent": "imat-quiz-importer" },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400 && res.headers.location) {
            res.resume();
            if (redirectsLeft <= 0) return reject(new UnsafeUrlError("too many redirects"));
            return go(new URL(res.headers.location, u).toString(), redirectsLeft - 1).then(resolve, reject);
          }
          if (status !== 200) {
            res.resume();
            return reject(new Error(`download failed (${status})`));
          }
          const declared = Number(res.headers["content-length"] ?? 0);
          if (declared > maxBytes) {
            res.destroy();
            return reject(new Error(`file larger than ${maxBytes} bytes`));
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > maxBytes) {
              res.destroy();
              reject(new Error(`file larger than ${maxBytes} bytes`));
            } else chunks.push(c);
          });
          res.on("end", () =>
            resolve({ bytes: Buffer.concat(chunks), contentType: String(res.headers["content-type"] ?? "") }),
          );
          res.on("error", reject);
        },
      );
      req.on("timeout", () => req.destroy(new Error("download timed out")));
      req.on("error", reject);
      req.end();
    });
  return go(url, opts.maxRedirects ?? 3);
}
