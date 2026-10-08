import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { safeRedirectTarget } from "@/lib/safe-redirect";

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
  "status",
  "dokumentation",
  "api-referenz",
  "wordpress-plugin",
  "support",
  "ueber-uns",
  "datenschutz",
  "agb",
  "impressum",
];

// Path segments that exist under app/[slug]/ — valid on restaurant subdomains.
// Keep in sync with the actual folders under web/app/[slug]/.
const SLUG_SUBROUTES = ["manage", "embed", "loyalty", "verify"];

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
    if (!isLoggedIn) return NextResponse.redirect(new URL("/login", req.url));
    if (!worksAbovePlatform) {
      return NextResponse.redirect(new URL("/admin/dashboard", req.url));
    }
    return NextResponse.next();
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
    return NextResponse.next();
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

  if (pathname === "/login" && isLoggedIn) {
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

export default function middleware(req: NextRequest) {
  const hostname = req.headers.get("host") || "";
  const { pathname } = req.nextUrl;

  const legacyRedirect = legacyHostRedirect(req);
  if (legacyRedirect) return legacyRedirect;

  // Restaurant subdomain - handle BEFORE auth so req.nextUrl keeps the real
  // subdomain hostname. If handled inside auth(), req.nextUrl is normalised to
  // AUTH_URL (www.platzeo.de), making the rewrite cross-origin and causing a
  // redirect loop.
  if (!isRootHost(hostname)) {
    if (
      pathname.startsWith("/api") ||
      pathname.startsWith("/_next") ||
      pathname.startsWith("/logos") ||
      pathname.startsWith("/photos") ||
      pathname.startsWith("/uploads") ||
      pathname.startsWith("/my") ||
      // app/robots.ts must answer on tenant hosts too; without this it would
      // fall into the "invalid subpath" 404 below.
      pathname === "/robots.txt"
    ) {
      return NextResponse.next();
    }

    const slug = hostname.split(".")[0];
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

  // The login routes set and clear the login cookies themselves. Passed
  // through auth() as well, each of their answers carried the wrapper's
  // cookies next to the route's own: two different CSRF cookies on a first
  // request, and after a login the old session next to the new one. Which
  // of the two a client kept was a matter of order.
  if (pathname.startsWith("/api/auth/")) {
    return NextResponse.next();
  }

  // Main domain - auth-protected routes
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (mainDomainMiddleware as any)(req);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|logos/|photos/|uploads/).*)",
  ],
};
