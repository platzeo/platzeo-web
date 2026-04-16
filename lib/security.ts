import { createHash, randomBytes, timingSafeEqual } from "crypto";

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

/**
 * Rejects private-network, loopback, link-local, and metadata endpoints
 * so server-initiated fetches (webhooks, importers, …) cannot hit
 * internal services (SSRF).
 */
export function isPublicHttpUrl(raw: string): {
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
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    return { ok: false, reason: "https_required" };
  }
  const host = url.hostname.toLowerCase();
  if (!host) return { ok: false, reason: "invalid_host" };
  if (
    host === "localhost" ||
    host === "ip6-localhost" ||
    host === "ip6-loopback" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan")
  ) {
    return { ok: false, reason: "private_host" };
  }
  // IPv4 literal?
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const o = v4.slice(1).map((n) => parseInt(n, 10));
    if (o.some((n) => n < 0 || n > 255)) {
      return { ok: false, reason: "invalid_ip" };
    }
    const [a, b] = o;
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) || // link-local + metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224 // multicast + reserved
    ) {
      return { ok: false, reason: "private_ip" };
    }
  }
  // IPv6 literal
  if (host.startsWith("[") && host.endsWith("]")) {
    const inner = host.slice(1, -1);
    const lower = inner.toLowerCase();
    if (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fe80:") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("ff")
    ) {
      return { ok: false, reason: "private_ip" };
    }
  }
  return { ok: true };
}

/**
 * In-memory token-bucket rate limiter keyed by an arbitrary string.
 * Not durable across instances - use a shared store (Redis) in HA setups.
 */
interface Bucket {
  count: number;
  resetAt: number;
}
const buckets = new Map<string, Bucket>();

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { ok: boolean; retryAfter: number } {
  const now = Date.now();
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

export function clientIp(req: Request): string {
  const h = req.headers;
  const xf = h.get("x-forwarded-for");
  if (xf) return xf.split(",")[0]!.trim();
  return h.get("x-real-ip") || "unknown";
}
