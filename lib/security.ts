import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { isIP } from "net";

/**
 * Returns a random URL-safe token (base64url) with ~256 bits of entropy.
 */
export function generateSecureToken(bytes = 32): string {
  return randomBytes(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * SHA-256 hash of a token, hex-encoded. Use for at-rest storage so that
 * a DB leak does not give an attacker live bearer credentials.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Constant-time string comparison.
 */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Escape HTML for safe interpolation into an HTML document.
 */
export function escapeHtml(input: unknown): string {
  const s = input == null ? "" : String(input);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Escape a URL for interpolation into an HTML attribute. Only permits
 * http(s), mailto, and tel schemes; anything else becomes "#".
 */
export function escapeUrl(url: unknown): string {
  if (url == null) return "";
  const s = String(url).trim();
  if (!s) return "";
  const lower = s.toLowerCase();
  const ok =
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("tel:") ||
    lower.startsWith("/");
  if (!ok) return "#";
  return escapeHtml(s);
}

/**
 * Returns the canonical application base URL (no trailing slash). Prefers
 * AUTH_URL (server-only), falls back to NEXT_PUBLIC_APP_URL. Never trusts
 * the incoming Host header.
 */
export function appBaseUrl(): string {
  const url =
    process.env.AUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000";
  return url.replace(/\/+$/, "");
}

/**
 * Ensures a user-supplied callback/redirect URL targets our own app.
 * Accepts same-origin absolute URLs or relative paths. Anything else
 * returns the provided default.
 */
export function safeCallbackUrl(
  raw: string | null | undefined,
  fallback = "/",
): string {
  if (!raw) return fallback;
  const s = raw.trim();
  if (!s) return fallback;
  // Disallow protocol-relative and schemes other than our own.
  if (s.startsWith("//")) return fallback;
  if (s.startsWith("/") && !s.startsWith("/\\")) return s;
  try {
    const target = new URL(s);
    const base = new URL(appBaseUrl());
    const baseHost = base.host.toLowerCase();
    const targetHost = target.host.toLowerCase();
    const suffix =
      baseHost.startsWith("www.") ? baseHost.slice(4) : baseHost;
    if (
      targetHost === baseHost ||
      targetHost === suffix ||
      targetHost.endsWith("." + suffix)
    ) {
      if (target.protocol === "http:" || target.protocol === "https:") {
        return target.toString();
      }
    }
  } catch {
    // fall through
  }
  return fallback;
}

// ─── Outgoing requests (SSRF) ────────────────────────────────────────

/**
 * Development-only allowance for server-initiated requests (webhooks) to the
 * machine of the developer: `WEBHOOK_ALLOW_LOOPBACK=1` lets plain http and
 * loopback targets (127.0.0.0/8, ::1, localhost) through.
 *
 * It cannot be switched on in a production build: `next build` fixes
 * `NODE_ENV` to "production", and then the variable is ignored. Private
 * ranges other than loopback (10/8, 192.168/16, link-local, metadata) stay
 * blocked even with the allowance.
 */
export function loopbackTargetsAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.NODE_ENV === "production") return false;
  return env.WEBHOOK_ALLOW_LOOPBACK === "1" || env.WEBHOOK_ALLOW_LOOPBACK === "true";
}

export type AddressClass = "public" | "loopback" | "private";

function classifyIpv4(o: number[]): AddressClass {
  const [a, b, c] = o;
  if (a === 127) return "loopback";
  if (
    a === 0 || // "this network"
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // documentation
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // documentation
    (a === 203 && b === 0 && c === 113) || // documentation
    a >= 224 // multicast, reserved, broadcast
  ) {
    return "private";
  }
  return "public";
}

/** Expands an IPv6 literal to its eight 16-bit groups, or null. */
function ipv6Groups(address: string): number[] | null {
  let a = address.toLowerCase();
  const zone = a.indexOf("%");
  if (zone !== -1) a = a.slice(0, zone);
  // An embedded dotted quad (::ffff:1.2.3.4) becomes two groups.
  const lastColon = a.lastIndexOf(":");
  const tailPart = a.slice(lastColon + 1);
  if (tailPart.includes(".")) {
    const quad = tailPart.split(".").map(Number);
    if (quad.length !== 4 || quad.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    a = `${a.slice(0, lastColon + 1)}${((quad[0] << 8) | quad[1]).toString(16)}:${((quad[2] << 8) | quad[3]).toString(16)}`;
  }
  const halves = a.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [
    ...left,
    ...Array<string>(halves.length === 2 ? missing : 0).fill("0"),
    ...right,
  ].map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.length === 8 && groups.every((g) => !Number.isNaN(g)) ? groups : null;
}

/**
 * Is this IP address (v4 or v6 literal, no brackets) one a server-initiated
 * request may go to? Everything that is not plainly a public unicast address
 * counts as private, including IPv4 addresses wrapped in IPv6 (mapped,
 * compatible, NAT64, 6to4).
 */
export function classifyIpAddress(address: string): AddressClass {
  const version = isIP(address);
  if (version === 4) return classifyIpv4(address.split(".").map(Number));
  if (version !== 6) return "private";
  const g = ipv6Groups(address);
  if (!g) return "private";
  const v4 = (hi: number, lo: number) => classifyIpv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  const leadingZero = g.slice(0, 5).every((x) => x === 0);
  if (leadingZero && g[5] === 0 && g[6] === 0 && g[7] === 1) return "loopback"; // ::1
  if (leadingZero && g[5] === 0 && g[6] === 0 && g[7] === 0) return "private"; // ::
  if (leadingZero && g[5] === 0xffff) return v4(g[6], g[7]); // ::ffff:a.b.c.d
  if (leadingZero && g[5] === 0) return v4(g[6], g[7]); // ::a.b.c.d (deprecated)
  if (g[0] === 0x64 && g[1] === 0xff9b) return v4(g[6], g[7]); // NAT64
  if (g[0] === 0x2002) return v4(g[1], g[2]); // 6to4
  if ((g[0] & 0xfe00) === 0xfc00) return "private"; // unique local fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return "private"; // link-local fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return "private"; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return "private"; // documentation
  if ((g[0] & 0xe000) !== 0x2000) return "private"; // not global unicast 2000::/3
  return "public";
}

/** May a server-initiated request connect to this resolved address? */
export function isAddressAllowed(
  address: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const kind = classifyIpAddress(address);
  if (kind === "public") return true;
  return kind === "loopback" && loopbackTargetsAllowed(env);
}

/**
 * First check of a URL the server is asked to call (webhooks, importers, …):
 * scheme, host name and, for IP literals, the address. A host *name* that
 * passes here can still resolve to a private address, so this is never
 * enough by itself: the request must go out through `safeFetch`
 * (lib/webhooks.ts), which checks the address it actually connects to.
 */
export function isPublicHttpUrl(
  raw: string,
  env: Record<string, string | undefined> = process.env,
): {
  ok: boolean;
  reason?: string;
} {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: "scheme_not_allowed" };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "credentials_in_url" };
  }
  const loopbackOk = loopbackTargetsAllowed(env);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return { ok: false, reason: "invalid_host" };

  // WHATWG URL parsing has already turned decimal, octal and hex IPv4 forms
  // (2130706433, 0x7f.1, 017700000001) into dotted quads.
  const literal = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (isIP(literal)) {
    const kind = classifyIpAddress(literal);
    if (kind === "private") return { ok: false, reason: "private_ip" };
    if (kind === "loopback" && !loopbackOk) return { ok: false, reason: "private_ip" };
    if (url.protocol !== "https:" && kind !== "loopback") {
      return { ok: false, reason: "https_required" };
    }
    return { ok: true };
  }

  if (host === "localhost" || host.endsWith(".localhost")) {
    return loopbackOk ? { ok: true } : { ok: false, reason: "private_host" };
  }
  if (
    host === "ip6-localhost" ||
    host === "ip6-loopback" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa") ||
    !host.includes(".") // single-label names only exist on a local network
  ) {
    return { ok: false, reason: "private_host" };
  }
  // Plain http only for the development loopback allowance above.
  if (url.protocol !== "https:") {
    return { ok: false, reason: "https_required" };
  }
  return { ok: true };
}

// ─── Rate limiting (per process) ─────────────────────────────────────

/**
 * Counters in the memory of this process. Routes should use `rateLimitDb`
 * from lib/api-rate-limit.ts, which counts in Postgres and therefore holds
 * across restarts and processes; this one remains as its fallback when the
 * database cannot be reached and for callers that are synchronous.
 */
interface Bucket {
  count: number;
  resetAt: number;
}
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 50_000;
let lastBucketSweep = 0;

/** Drops windows that have ended, at most once a minute or when the map is full. */
function sweepBuckets(now: number) {
  if (buckets.size < MAX_BUCKETS && now - lastBucketSweep < 60_000) return;
  lastBucketSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt < now) buckets.delete(key);
  }
  // Still full of live windows: drop the oldest entries rather than grow.
  if (buckets.size >= MAX_BUCKETS) {
    let excess = buckets.size - MAX_BUCKETS + 1;
    for (const key of buckets.keys()) {
      if (excess-- <= 0) break;
      buckets.delete(key);
    }
  }
}

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  sweepBuckets(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfter: 0 };
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return {
      ok: false,
      retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  return { ok: true, retryAfter: 0 };
}

// ─── Client address ──────────────────────────────────────────────────

/**
 * How many reverse proxies of ours stand between the internet and this
 * process. Production: one nginx, so 1 (the default). Each of them must
 * append the address it saw to X-Forwarded-For
 * (`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`).
 * 0 means the app is reachable directly and no header can be believed.
 * Set with `TRUSTED_PROXY_HOPS`.
 */
export function trustedProxyHops(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.TRUSTED_PROXY_HOPS;
  if (raw === undefined || raw.trim() === "") return 1;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 1;
}

/**
 * Canonical form of a client address for use as a rate-limit key: IPv4 as
 * is, IPv6 cut to its /64 (one customer line usually owns a whole /64, so
 * single addresses are free to rotate). Anything else is "invalid".
 *
 * A loopback address is "local": it is what the app sees when a request
 * comes from the same machine with no proxy in front (development, the test
 * server, a browser on the box). It says nothing about who the client is,
 * so it must not be mistaken for one client; see `isClientAddressKnown`.
 */
export function normaliseClientAddress(value: string): string {
  let v = value.trim().slice(0, 64);
  if (v.startsWith("[")) {
    const close = v.indexOf("]");
    v = v.slice(1, close === -1 ? undefined : close);
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(v)) {
    v = v.slice(0, v.lastIndexOf(":")); // 1.2.3.4:5678
  }
  const version = isIP(v);
  if (version !== 0 && classifyIpAddress(v) === "loopback") return "local";
  if (version === 4) return v;
  if (version === 6) {
    const g = ipv6Groups(v);
    if (!g) return "invalid";
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
      return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
    }
    return `${g
      .slice(0, 4)
      .map((x) => x.toString(16))
      .join(":")}::/64`;
  }
  return "invalid";
}

/**
 * The address of the client as far as it can be trusted.
 *
 * X-Forwarded-For is a list that every proxy appends to. Its first entries
 * are whatever the client chose to send; only the entries our own proxies
 * appended are facts. With `n` trusted proxies the client is the n-th entry
 * from the right. The first entry is never used: taking it let anyone pick a
 * fresh rate-limit bucket per request.
 *
 * With no usable header every request shares the key "unknown", which makes
 * limits stricter, not weaker. The same goes for "local" (a loopback peer),
 * "invalid" and "direct". A limit that would lock real people out when
 * strangers share its key has to ask `isClientAddressKnown` first.
 */
export function clientIp(
  req: { headers: Pick<Headers, "get"> },
  env: Record<string, string | undefined> = process.env,
): string {
  const hops = trustedProxyHops(env);
  if (hops === 0) return "direct";
  const h = req.headers;
  const xf = h.get("x-forwarded-for");
  if (xf) {
    const entries = xf
      .split(",")
      .map((e) => e.trim())
      .filter(Boolean);
    // Fewer entries than proxies means a proxy did not append; the leftmost
    // entry is then the best that is left.
    const entry = entries[Math.max(0, entries.length - hops)];
    if (entry) return normaliseClientAddress(entry);
  }
  // nginx overwrites X-Real-IP with the peer address, so with one proxy it
  // is as good as the last X-Forwarded-For entry.
  if (hops === 1) {
    const real = h.get("x-real-ip");
    if (real) return normaliseClientAddress(real);
  }
  return "unknown";
}

/**
 * Does a value returned by `clientIp` name one client? False for the shared
 * keys "unknown", "local", "invalid" and "direct", under which everybody
 * without a usable address is counted together.
 */
export function isClientAddressKnown(address: string): boolean {
  return address !== "unknown" && address !== "local" && address !== "invalid" && address !== "direct";
}
