import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { safeRedirectTarget } from "@/lib/safe-redirect";
import { hasIllFormedText } from "@/lib/api-errors";
import { allowedMethods, answeredByRoute } from "@/lib/route-allow";
import { PROXY_BODY_LIMIT_BYTES } from "@/lib/body-limit";
import { REQUESTED_PATH_HEADER } from "@/lib/two-factor/requirement";
import { SECOND_STEP_COOKIE } from "@/lib/two-factor/challenge";
import { servedNames } from "@/lib/custom-domain/active";
import { foreignSite, guestApiPath, walletLinkSlug } from "@/lib/custom-domain/hosts";
import { listedRestaurants, restaurantExists } from "@/lib/directory/entries";
import { currentSlugFor } from "@/lib/slug-redirects";
import { isPlatzeoHost } from "@/lib/platform/own-hosts";
import { withoutEarlyRenewal } from "@/lib/session-renewal";
import { ownNameOrigin, restaurantOrigin } from "@/lib/restaurant-url";
import { appBaseUrl } from "@/lib/security";
import { hostNameOf, tenantSlugOfHost } from "@/lib/tenant-host";

// Hostnames that serve the main app (admin/platform/login)
const ROOT_HOSTNAMES = new Set([
  "platzeo.de",
  "www.platzeo.de",
  "platzeo.rbm.systems",
]);

// Local servers: `localhost` on any port is a root host, so a second server
// next to the dev one (the test server on 3200, a preview build) is not
// mistaken for a restaurant called "localhost". `<slug>.localhost:<port>`
// stays a tenant host.
const LOCAL_ROOT_HOST = /^localhost(:\d+)?$/;

function isRootHost(hostname: string): boolean {
  return ROOT_HOSTNAMES.has(hostname) || LOCAL_ROOT_HOST.test(hostname);
}

const SYSTEM_PREFIXES = [
  "",
  "admin",
  "platform",
  "login",
  "signup",
  "forgot-password",
  "reset-password",
  "invite",
  "api",
  "_next",
  "logos",
  "photos",
  "uploads",
  "verify",
  "my",
  "features",
  "integrationen",
  "preise",
  "tarif-finder",
  "status",
  "dokumentation",
  "api-referenz",
  "wordpress-plugin",
  "support",
  "ueber-uns",
  "restaurants",
  "wechseln",
  "datenschutz",
  "agb",
  "impressum",
];

// Path segments that exist under app/[slug]/ — valid on restaurant subdomains.
// Keep in sync with the actual folders under web/app/[slug]/.
// "r" is the short manage link of a text message.
const SLUG_SUBROUTES = ["manage", "pay", "gutschein", "widerruf", "embed", "loyalty", "verify", "impressum", "datenschutz", "r"];

// Account roles that work above a single restaurant and therefore land in
// /platform. Keep in step with the roles of level "platform" and
// "organisation" in lib/permissions/roles.ts (not imported here to keep the
// middleware bundle small).
const PLATFORM_AREA_ROLES = new Set(["platform_admin", "platform_support", "org_owner"]);

// Guest-account session cookie used for /my. Must mirror
// lib/guest-auth.ts GUEST_SESSION_COOKIE.
const GUEST_SESSION_COOKIE = "platzeo_guest_session";
const MY_PUBLIC_PREFIXES = [
  "/my/login",
  "/my/signup",
  "/my/magic",
  "/my/forgot-password",
  "/my/reset-password",
];

/**
 * Tells the layouts which page was asked for. They do not get to know it
 * from Next, and one that sends the person to the two-factor setup first
 * hands it on as the target (`signInPath` in lib/permissions/identity.ts).
 */
function withRequestedPath(req: NextRequest): NextResponse {
  const headers = new Headers(req.headers);
  headers.set(REQUESTED_PATH_HEADER, `${req.nextUrl.pathname}${req.nextUrl.search}`);
  return NextResponse.next({ request: { headers } });
}

// Auth-wrapped handler - only used for main domain requests
const mainDomainMiddleware = auth((req) => {
  const { pathname } = req.nextUrl;
  const hostname = req.headers.get("host") || "";

  // On production main domain, redirect restaurant slug paths to subdomains
  if (hostname === "www.platzeo.de" || hostname === "platzeo.de") {
    const firstSegment = pathname.split("/")[1];
    // Segments with a dot are root-level static files (widget.js, robots.txt,
    // sitemap.xml), never restaurant slugs — redirecting them to
    // <file>.platzeo.de breaks the embed script and crawlers.
    if (
      firstSegment &&
      !firstSegment.includes(".") &&
      !SYSTEM_PREFIXES.includes(firstSegment)
    ) {
      const rest = pathname.slice(firstSegment.length + 1);
      // Keep the query string — manage/cancel links from confirmation emails
      // carry their token in ?token=… and break without it.
      return NextResponse.redirect(
        `https://${firstSegment}.platzeo.de${rest || "/"}${req.nextUrl.search}`,
        { status: 301 },
      );
    }
  }

  const isLoggedIn = !!req.auth;
  // Account role: only decides which area a signed-in person belongs in.
  // What they may do there is checked per request in lib/permissions.
  const role = req.auth?.user?.role;
  const worksAbovePlatform = !!role && PLATFORM_AREA_ROLES.has(role);

  if (pathname.startsWith("/platform")) {
    if (!isLoggedIn) {
      // As for /admin below: a link into the platform area leads there
      // after the sign-in instead of ending on the start page (V2A-205).
      const login = new URL("/login", req.url);
      if (pathname !== "/platform") {
        const target = safeRedirectTarget(`${pathname}${req.nextUrl.search}`, req.nextUrl.origin, {
          pathPrefix: "/platform",
        });
        if (target) login.searchParams.set("callbackUrl", target);
      }
      return NextResponse.redirect(login);
    }
    // Who may be here is decided by app/platform/layout.tsx, against the
    // database. The role in the session token is up to five minutes old: a
    // person who had just become an owner was sent to the admin by it, and
    // one who no longer was got as far as the layout anyway (ORG-016).
    return withRequestedPath(req);
  }

  if (pathname.startsWith("/admin")) {
    if (!isLoggedIn) {
      const login = new URL("/login", req.url);
      // After signing in the person lands where they wanted to go: a
      // bookmark, a link from a mail to the restaurant (app/admin/open) or
      // from a colleague. The dashboard is where the login leads anyway, so
      // it needs no return address. The target is judged here and again by
      // the login page (lib/safe-redirect.ts): only our own admin paths.
      if (pathname !== "/admin" && pathname !== "/admin/dashboard") {
        const target = safeRedirectTarget(`${pathname}${req.nextUrl.search}`, req.nextUrl.origin, {
          pathPrefix: "/admin",
        });
        if (target) login.searchParams.set("callbackUrl", target);
      }
      return NextResponse.redirect(login);
    }
    return withRequestedPath(req);
  }

  if (pathname.startsWith("/my")) {
    const isPublic = MY_PUBLIC_PREFIXES.some(
      (p) => pathname === p || pathname.startsWith(`${p}/`),
    );
    if (!isPublic) {
      const guestCookie = req.cookies.get(GUEST_SESSION_COOKIE)?.value;
      if (!guestCookie) {
        const loginUrl = new URL("/my/login", req.url);
        loginUrl.searchParams.set("next", pathname);
        return NextResponse.redirect(loginUrl);
      }
    }
    return NextResponse.next();
  }

  // Somebody in the middle of signing in gets their code step, also in a
  // browser where another person is still signed in: whoever just set a new
  // password there must not end up in that person's account.
  const codeDue = req.nextUrl.searchParams.get("step") === "code" && req.cookies.has(SECOND_STEP_COOKIE);
  if (pathname === "/login" && isLoggedIn && !codeDue) {
    // A login link with a target, opened by somebody who is signed in
    // already, leads to the target (V2A-205). Only into the two areas a
    // staff account has; everything else gets the start page as before.
    const wanted = req.nextUrl.searchParams.get("callbackUrl");
    for (const pathPrefix of ["/admin", "/platform"]) {
      const target = safeRedirectTarget(wanted, req.nextUrl.origin, { pathPrefix });
      if (target) return NextResponse.redirect(new URL(target, req.url));
    }
    if (worksAbovePlatform) {
      // app/platform/page.tsx picks the start page for the account.
      return NextResponse.redirect(new URL("/platform", req.url));
    }
    return NextResponse.redirect(new URL("/admin/dashboard", req.url));
  }

  return NextResponse.next();
});

// Legacy / fallback hosts. `platzeo.rbm.systems` and `<slug>.platzeo.rbm.systems`
// point at the same server and share the multi-SAN cert with their
// platzeo.de twins, but platzeo.de is canonical. Redirect plain page
// navigations there so crawlers and users end up on one origin.
// Deliberately NOT redirected: API paths (POST bodies are dropped on
// redirect; API clients may still use the old host), non-GET requests, and
// the OAuth host (its callback URLs are registered with third parties).
const LEGACY_ROOT_SUFFIX = ".platzeo.rbm.systems";
const LEGACY_ROOT_HOST = "platzeo.rbm.systems";

function legacyHostRedirect(req: NextRequest): NextResponse | null {
  const hostname = (req.headers.get("host") || "").toLowerCase();
  const { pathname, search } = req.nextUrl;
  const isLegacy =
    hostname === LEGACY_ROOT_HOST || hostname.endsWith(LEGACY_ROOT_SUFFIX);
  if (!isLegacy) return null;
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  if (pathname.startsWith("/api") || pathname.startsWith("/_next")) return null;

  const sub = hostname === LEGACY_ROOT_HOST
    ? ""
    : hostname.slice(0, -LEGACY_ROOT_SUFFIX.length);
  if (sub === "oauth") return null;

  // Root -> www (matches the apex->www 301 nginx already does for platzeo.de);
  // tenant -> same slug on platzeo.de. Absolute URL built from the Host
  // header, so it is unaffected by auth() normalising req.nextUrl to
  // AUTH_URL (the documented redirect-loop pitfall below) — and platzeo.de
  // never redirects back to rbm.systems, so no loop is possible.
  const target = sub ? `${sub}.platzeo.de` : "www.platzeo.de";
  return NextResponse.redirect(`https://${target}${pathname}${search}`, {
    status: 301,
  });
}

// ── Requests of machines ──────────────────────────────────────────
//
// The public API. Everything below /api/v1 that no route file answers
// (lib/route-methods.ts) gets an answer a program can read: JSON with a
// code, not the marketing site's 404 page, and a 405 that names the methods
// that work.
function publicApiAnswer(req: NextRequest): NextResponse | null {
  const path = req.nextUrl.pathname.replace(/\/+$/, "");
  if (path !== "/api/v1" && !path.startsWith("/api/v1/")) return null;
  const headers = { "Cache-Control": "no-store" };
  const allowed = allowedMethods(path);
  if (!allowed) {
    return NextResponse.json(
      { error: "Diesen Endpunkt gibt es nicht.", code: "NOT_FOUND" },
      { status: 404, headers },
    );
  }
  if (!allowed.includes(req.method)) {
    return NextResponse.json(
      { error: "Diese Methode wird hier nicht unterstützt.", code: "METHOD_NOT_ALLOWED" },
      { status: 405, headers: { ...headers, Allow: allowed.filter((m) => m !== "OPTIONS").join(", ") } },
    );
  }
  return null;
}

/**
 * A method the route of the address does not have (MX-07). Next answers it
 * with an empty 405 and no Allow header; this one says which methods work,
 * in the JSON /api/v1 uses. The list comes from the route files
 * (lib/route-methods.ts, generated, checked by a unit test). Addresses
 * outside /api only on the root hosts: on a restaurant's host they lead to
 * its pages, not to these routes.
 */
function methodNotAllowed(req: NextRequest, onRootHost: boolean): NextResponse | null {
  const { pathname } = req.nextUrl;
  const api = pathname.startsWith("/api/");
  if (!api && !onRootHost) return null;
  if (pathname === "/api/v1" || pathname.startsWith("/api/v1/")) return null;
  const allowed = allowedMethods(pathname);
  if (!allowed || allowed.includes(req.method) || answeredByRoute(pathname, req.method)) return null;
  return NextResponse.json(
    { error: "Diese Methode wird hier nicht unterstützt.", code: "METHOD_NOT_ALLOWED" },
    { status: 405, headers: { "Cache-Control": "no-store", Allow: allowed.join(", ") } },
  );
}

/**
 * A request that brings its own credential (a staff-app session, an OAuth
 * token, an API key) or goes to an endpoint only programs call. It has no
 * browser session, so it must not be handed login cookies: passed through
 * the auth wrapper below, every answer carried `authjs.csrf-token` and
 * `authjs.callback-url`, also a 401 and a 429. Its answers are also never
 * stored on the way: they hold guests' data or tokens.
 */
function isMachineRequest(req: NextRequest): boolean {
  const { pathname } = req.nextUrl;
  if (!pathname.startsWith("/api/")) return false;
  if (
    pathname.startsWith("/api/v1/") ||
    pathname.startsWith("/api/cron/") ||
    pathname.startsWith("/api/calendar/") ||
    // The free times of the guests' directory: no login, no cookie.
    pathname.startsWith("/api/directory/") ||
    pathname === "/api/integrations/telegram" ||
    pathname === "/api/health" ||
    pathname.startsWith("/api/health/") ||
    pathname === "/api/client-errors" ||
    pathname === "/api/oauth/token" ||
    pathname === "/api/oauth/revoke" ||
    pathname === "/api/oauth/register" ||
    pathname === "/api/oauth/metadata" ||
    pathname === "/api/mcp" ||
    pathname.startsWith("/api/mcp/") ||
    pathname.startsWith("/api/oauth/fonts/")
  ) {
    return true;
  }
  return /^Bearer\s/i.test(req.headers.get("authorization") ?? "") || req.headers.has("x-api-key");
}

/**
 * A Host header that is no host name: `a%00b.localhost` used to be taken
 * for the restaurant "a<NUL>b", looked up, and the database's refusal was
 * written into the log with a stack on every request (S2CF-01). Letters,
 * digits, dot, hyphen and underscore, a port, or an address in brackets;
 * everything else is refused before anything is looked up.
 */
const HOST_HEADER = /^(?:[A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;

function unusableHost(req: NextRequest): NextResponse | null {
  const host = req.headers.get("host");
  if (!host || HOST_HEADER.test(host)) return null;
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Diese Adresse ist ungültig.", code: "INVALID_PATH" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  return new NextResponse("Bad Request", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

/**
 * A path no route can answer: a NUL byte (the database refuses it with an
 * error, which reached the caller as a 500) or a percent-escape that does
 * not decode. Refused here, once, for pages and API alike.
 */
function unusablePath(req: NextRequest): NextResponse | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(req.nextUrl.pathname);
  } catch {
    decoded = "\u0000";
  }
  if (!decoded.includes("\u0000")) return null;
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Diese Adresse ist ungültig.", code: "INVALID_PATH" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  return new NextResponse("Bad Request", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

/**
 * Where the guest account of a restaurant host lives: the root host above
 * it. Null for a host that is not below one of ours; `/my` is then no valid
 * path there and gets the 404 of the restaurant hosts.
 */
function guestAccountRoot(hostname: string): string | null {
  const parent = hostname.toLowerCase().split(".").slice(1).join(".");
  if (LOCAL_ROOT_HOST.test(parent)) return `http://${parent}`;
  if (parent === "platzeo.de" || parent === LEGACY_ROOT_HOST) return "https://www.platzeo.de";
  return null;
}

/**
 * Sends the browser to `target` on the root host. In production that is a
 * plain redirect. On a local server it cannot be one: Next knows every
 * request under the address the server is bound to (localhost:<port>,
 * whatever the Host header says) and turns a Location on that address into
 * a relative one, which a browser on `<slug>.localhost` follows back to
 * the same page, for ever. There the answer is a page that forwards.
 */
function leaveForRootHost(target: string): NextResponse {
  if (!/^http:\/\/localhost(:\d+)?\//.test(target)) {
    return NextResponse.redirect(target, { status: 307 });
  }
  const href = target.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=${href}"><a href="${href}">${href}</a>`,
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

/**
 * A JSON body with a NUL character in it, for any route below /api. The
 * database stores no NUL in text and answers one with an error, which
 * reached the caller as a 500 wherever a route forgot its own check. No
 * name, note or address holds one, so such a body is refused here, once,
 * before a route sees it. Next buffers the body for the proxy, the route
 * reads it again.
 *
 * What the body is decides, not what its Content-Type says (S2CI-2): a
 * route's request.json() parses a body sent as text/plain, as a form or
 * without a type all the same. Not judged here: a multipart body that is
 * one (uploads are binary), the forms of the sign-in and OAuth routes,
 * which read them as forms and check themselves, and the payment
 * provider's signed events, which are only read after their signature has
 * been checked.
 */
const NUL_IN_JSON = /\u0000|(?<!\\)(?:\\\\)*\\u0000/;
// Every body is checked whole, whatever its size (S2CJ-1: above 1 MB the
// check used to stop, and the junk reached the database). Next buffers a
// body for the proxy up to this size and hands a route no more than that
// (next.config.ts sets the same number), so a larger body could never be
// read whole by anybody: it is refused with 413. The largest a route takes
// is a picture of 5 MB as multipart.
const MAX_BODY_BYTES = PROXY_BODY_LIMIT_BYTES;
// The same for text that is no text (S2CF-04): bytes that are not UTF-8, and
// half of a surrogate pair, which JSON can only spell as an escape. A body
// with such an escape in it is parsed here to see whether the half stands
// alone; an emoji written as two escapes is fine.
const SURROGATE_ESCAPE = /\\u[dD][89a-fA-F][0-9a-fA-F]{2}/;

// Routes that read a body declared as a form with formData().
const FORM_ROUTES = ["/api/oauth/", "/api/auth/callback/", "/api/auth/signin", "/api/auth/signout"];

/** True for a body no route takes for JSON: a form where one is read, a real multipart body. */
function readAsForm(pathname: string, contentType: string, bytes: ArrayBuffer): boolean {
  if (/^application\/x-www-form-urlencoded\b/i.test(contentType)) {
    return !/json/i.test(contentType) && FORM_ROUTES.some((prefix) => pathname.startsWith(prefix));
  }
  if (!/^multipart\//i.test(contentType)) return false;
  // A multipart body starts with its boundary line; JSON never starts so.
  const head = new Uint8Array(bytes.slice(0, 2));
  return head.length === 2 && head[0] === 0x2d && head[1] === 0x2d;
}

function illFormedJson(bytes: ArrayBuffer, text: string): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return true;
  }
  if (!SURROGATE_ESCAPE.test(text)) return false;
  try {
    return hasIllFormedText(JSON.parse(text));
  } catch {
    // Not JSON: the route says so in its own words.
    return false;
  }
}

function tooLarge(pathname: string): NextResponse {
  if (pathname.startsWith("/api/oauth/")) {
    return NextResponse.json(
      { error: "invalid_request", error_description: "The request body is too large" },
      { status: 413, headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
    );
  }
  return NextResponse.json(
    { error: "Die Anfrage ist zu groß.", code: "PAYLOAD_TOO_LARGE" },
    { status: 413, headers: { "Cache-Control": "no-store" } },
  );
}

/** Stripe's events: read as they are, after their signature has been checked. */
const SIGNED_EVENTS = ["/api/billing/webhook", "/api/payments/webhook"];

async function unusableBody(req: NextRequest): Promise<NextResponse | null> {
  const { pathname } = req.nextUrl;
  if (!pathname.startsWith("/api/") || SIGNED_EVENTS.includes(pathname)) return null;
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return null;
  const length = Number(req.headers.get("content-length") ?? "0");
  if (!req.body) return null;
  if (length > MAX_BODY_BYTES) return tooLarge(pathname);
  let text: string;
  let bytes: ArrayBuffer;
  try {
    // A copy: the request itself goes on to the login wrapper below, which
    // refuses a body somebody has read.
    bytes = await req.clone().arrayBuffer();
    text = new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
  // Sent without a length (chunked) and cut off by Next at the limit.
  if (bytes.byteLength >= MAX_BODY_BYTES) return tooLarge(pathname);
  if (readAsForm(pathname, (req.headers.get("content-type") ?? "").trim(), bytes)) return null;
  if (!NUL_IN_JSON.test(text) && !illFormedJson(bytes, text)) return null;
  // The OAuth endpoints answer in the words of RFC 6749, also here.
  if (pathname.startsWith("/api/oauth/")) {
    return NextResponse.json(
      { error: "invalid_request", error_description: "A parameter contains a character that is not allowed" },
      { status: 400, headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
    );
  }
  return NextResponse.json(
    { error: "Die Anfrage konnte nicht gelesen werden.", code: "INVALID_JSON" },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  );
}

// Folders whose requests used to bypass this file altogether (they were
// left out of the matcher). A GET or HEAD for them still goes straight on.
const FILE_PREFIXES = ["/_next/static/", "/_next/image", "/logos/", "/photos/", "/uploads/", "/fonts/"];

/**
 * A file is read, never written: any other method on a path outside /api
 * that ends in a file name is a 405 that names what works. The file server
 * behind this answered such a request with a 500.
 */
function fileRequestAnswer(req: NextRequest): NextResponse | null {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/api/")) return null;
  const reads = req.method === "GET" || req.method === "HEAD";
  if (reads) {
    // A dotfile below /uploads (the `.gitkeep` that keeps the folder in the
    // repository) is no upload. The file server finds it in public/ before
    // the uploads route is asked and answered with a 500 (S2GU-06).
    if (pathname.startsWith("/uploads/") && decodeURIComponent(pathname).split("/").some((part) => part.startsWith("."))) {
      return new NextResponse("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    return pathname === "/favicon.ico" || FILE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
      ? NextResponse.next()
      : null;
  }
  const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
  if (!/\.[a-z0-9]+$/i.test(lastSegment) && !pathname.startsWith("/_next/static/")) return null;
  const headers = { Allow: "GET, HEAD, OPTIONS" };
  if (req.method === "OPTIONS") return new NextResponse(null, { status: 204, headers });
  return new NextResponse("Method Not Allowed", {
    status: 405,
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}

const ROOT_FILE = /^\/[^/]+\.[a-z0-9]+$/i;

// ── A restaurant's own name ───────────────────────────────────────
//
// reservierung.alte-muehle.de (lib/custom-domain). Only the guest pages of
// that one restaurant and the API calls they make answer there. Everything
// else is refused before it is routed: admin, platform, every login, the
// guest account, the OAuth and MCP endpoints, the public API. So no route
// that sets a session cookie or reads one can be reached under a foreign
// name, and the request's own cookies are dropped as well: a proxy that
// forwards somebody's platzeo cookies under another name gets nothing.
// A Host header that belongs to nobody gets a 404.

function notServedHere(req: NextRequest): NextResponse {
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Nicht gefunden", code: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  const url = req.nextUrl.clone();
  url.pathname = "/__not_found__";
  return NextResponse.rewrite(url, { status: 404 });
}

async function foreignHostAnswer(req: NextRequest, host: string): Promise<NextResponse> {
  const { pathname, search } = req.nextUrl;
  // The deploy asks the server under its address, not under a name.
  if (pathname === "/api/health") return NextResponse.next();

  const names = await servedNames().catch(() => null);
  if (!names) {
    // Never read and not readable now: whose name this is, nobody knows.
    return new NextResponse("Service Unavailable", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "10" },
    });
  }
  const site = foreignSite(host, names.byName);
  if (site.kind === "unknown") return notServedHere(req);
  if (site.kind === "moved") {
    const origin = site.name ? ownNameOrigin(site.name) : restaurantOrigin(site.slug);
    return NextResponse.redirect(`${origin}${pathname}${search}`, { status: 307 });
  }
  // The guest account has one address, the main site's.
  if (pathname === "/my" || pathname.startsWith("/my/")) {
    return leaveForRootHost(`${appBaseUrl()}${pathname}${search}`);
  }

  const headers = new Headers(req.headers);
  headers.delete("cookie");
  headers.delete("authorization");
  // A wallet button of a mail from before the restaurant changed its slug:
  // the route sends it on to the new one.
  const walletSlug = walletLinkSlug(pathname);
  const oldWalletLink = !!walletSlug && walletSlug !== site.slug && (await currentSlugFor(walletSlug)) === site.slug;
  if (pathname === "/robots.txt" || oldWalletLink || guestApiPath(pathname, site.slug)) {
    return NextResponse.next({ request: { headers } });
  }
  const page = pathname.split("/")[1];
  if (page && !SLUG_SUBROUTES.includes(page)) return notServedHere(req);
  const url = req.nextUrl.clone();
  url.pathname = `/${site.slug}${pathname === "/" ? "" : pathname}`;
  return NextResponse.rewrite(url, { request: { headers } });
}


// ── The directory ─────────────────────────────────────────────────
//
// /restaurants and what is below it is for guests. It has nothing to do with
// a login, so it does not go through auth(), which would set its cookies. A
// restaurant that is not listed any more answers 410: search engines take
// such a page out at once. A page cannot set that status, so it is done here;
// the page itself says the rest.
async function directoryAnswer(req: NextRequest): Promise<NextResponse | null> {
  const [root, , slug, ...more] = req.nextUrl.pathname.split("/").filter(Boolean);
  if (root !== "restaurants") return null;
  if (!slug || more.length > 0) return NextResponse.next();
  const name = decodeURIComponent(slug);
  const gone = (await listedRestaurants([name])).length === 0 && (await restaurantExists(name));
  return gone ? NextResponse.rewrite(req.nextUrl, { status: 410 }) : NextResponse.next();
}

// ── MCP server ────────────────────────────────────────────────────
//
// AI assistants connect to https://mcp.platzeo.de (lib/mcp/config.ts). On
// that host every path is the MCP endpoint. The two metadata documents
// they look for answer on every host: the authorization server's on the
// OAuth host (its issuer), the protected resource's on the MCP host, and
// both on the main host for a local setup where all three are one.
const MCP_HOST = "mcp.platzeo.de";
const AUTH_SERVER_METADATA = "/.well-known/oauth-authorization-server";
const RESOURCE_METADATA = "/.well-known/oauth-protected-resource";
// What a person sees who opens the address in a browser. Same as
// MCP_DOCS_URL in lib/mcp/config.ts, which proxy.ts does not import.
const MCP_DOCS_URL = "https://www.platzeo.de/dokumentation/ki-assistent";

function isAt(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function mcpRewrite(req: NextRequest): NextResponse | null {
  const { pathname } = req.nextUrl;
  const onMcpHost = (req.headers.get("host") || "").toLowerCase().split(":")[0] === MCP_HOST;
  const target = isAt(pathname, AUTH_SERVER_METADATA)
    ? "/api/oauth/metadata"
    : isAt(pathname, RESOURCE_METADATA)
      ? "/api/mcp/metadata"
      : onMcpHost && !pathname.startsWith("/api/")
        ? "/api/mcp"
        : null;
  if (!target) return null;
  // A client opens its event stream with a GET that accepts
  // text/event-stream; any other GET is a person with a browser.
  if (
    target === "/api/mcp" &&
    (req.method === "GET" || req.method === "HEAD") &&
    !(req.headers.get("accept") || "").includes("text/event-stream")
  ) {
    return NextResponse.redirect(MCP_DOCS_URL, 302);
  }
  const url = req.nextUrl.clone();
  url.pathname = target;
  url.search = "";
  return NextResponse.rewrite(url);
}

export default async function middleware(req: NextRequest) {
  const hostname = (req.headers.get("host") || "").toLowerCase();
  const { pathname } = req.nextUrl;

  const badHost = unusableHost(req);
  if (badHost) return badHost;

  const unusable = unusablePath(req);
  if (unusable) return unusable;

  const fileAnswer = fileRequestAnswer(req);
  if (fileAnswer) return fileAnswer;

  // A host that is not Platzeo's: what it has nothing to do with is refused
  // before anything else is said about it, the rest goes through the checks
  // below and never past `if (foreign)`.
  const name = hostNameOf(hostname);
  const foreign = name && !isPlatzeoHost(name) ? await foreignHostAnswer(req, name) : null;
  if (foreign && foreign.status !== 200) return foreign;

  const wrongMethod = methodNotAllowed(req, isRootHost(hostname));
  if (wrongMethod) return wrongMethod;

  const badBody = await unusableBody(req);
  if (badBody) return badBody;

  if (foreign) return foreign;

  // Before the tenant hosts: mcp.platzeo.de is not a restaurant.
  const mcp = mcpRewrite(req);
  if (mcp) return mcp;

  const legacyRedirect = legacyHostRedirect(req);
  if (legacyRedirect) return legacyRedirect;

  const apiAnswer = publicApiAnswer(req);
  if (apiAnswer) return apiAnswer;

  // Restaurant subdomain - handle BEFORE auth so req.nextUrl keeps the real
  // subdomain hostname. If handled inside auth(), req.nextUrl is normalised to
  // AUTH_URL (www.platzeo.de), making the rewrite cross-origin and causing a
  // redirect loop.
  if (!isRootHost(hostname)) {
    // The guest account lives on the root host only. Its pages used to be
    // served under every restaurant's name as well, where the account's
    // API cannot tell its own pages from the restaurant's.
    if (pathname === "/my" || pathname.startsWith("/my/")) {
      const myRoot = guestAccountRoot(hostname);
      if (myRoot) return leaveForRootHost(`${myRoot}${pathname}${req.nextUrl.search}`);
    }

    if (
      pathname.startsWith("/api") ||
      pathname.startsWith("/_next") ||
      pathname.startsWith("/logos") ||
      pathname.startsWith("/photos") ||
      pathname.startsWith("/uploads") ||
      // app/robots.ts must answer on tenant hosts too; without this it would
      // fall into the "invalid subpath" 404 below.
      pathname === "/robots.txt"
    ) {
      return NextResponse.next();
    }

    const slug = tenantSlugOfHost(hostname, hostNameOf(new URL(appBaseUrl()).host).replace(/^www\./, "")) ?? "";
    const firstSegment = pathname.split("/")[1];
    const url = req.nextUrl.clone();

    // Reserved slugs (marketing / system paths) must never resolve as a
    // restaurant — e.g. ueber-uns.platzeo.de would otherwise accidentally
    // render the /ueber-uns marketing page. Force a 404 by rewriting to a
    // path that no route will match.
    const isReservedSlug = SYSTEM_PREFIXES.includes(slug);
    const isInvalidSubpath =
      !!firstSegment && !SLUG_SUBROUTES.includes(firstSegment);

    if (isReservedSlug || isInvalidSubpath) {
      url.pathname = "/__not_found__";
      return NextResponse.rewrite(url, { status: 404 });
    }

    url.pathname = `/${slug}${pathname === "/" ? "" : pathname}`;
    return NextResponse.rewrite(url);
  }

  // A file at the root of the site (widget.js, robots.txt, sitemap.xml, the
  // plugin's zip) has nothing to do with a login. Passed through auth(),
  // each answer set the CSRF and callback cookies: on every website that
  // loads widget.js, and for every crawler. No page has a dot in a
  // one-segment path.
  if (ROOT_FILE.test(pathname)) {
    return NextResponse.next();
  }

  // The login routes set and clear the login cookies themselves. Passed
  // through auth() as well, each of their answers carried the wrapper's
  // cookies next to the route's own: two different CSRF cookies on a first
  // request, and after a login the old session next to the new one. Which
  // of the two a client kept was a matter of order.
  if (pathname.startsWith("/api/auth/")) {
    return NextResponse.next();
  }

  if (isMachineRequest(req)) {
    const res = NextResponse.next();
    if (!pathname.startsWith("/api/oauth/fonts/")) res.headers.set("Cache-Control", "no-store");
    return res;
  }

  const directory = await directoryAnswer(req);
  if (directory) return directory;

  // Main domain - auth-protected routes
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return withoutEarlyRenewal(req, await (mainDomainMiddleware as any)(req));
}

// Every path. The folders of files used to be left out, so a NUL byte or a
// broken escape below /uploads and another method on a file never came
// here and were answered with a 500 (VG-06, V2M-3).
export const config = {
  matcher: ["/(.*)"],
};
