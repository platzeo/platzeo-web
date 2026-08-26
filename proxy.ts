import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Hostnames that serve the main app (admin/platform/login)
const ROOT_HOSTNAMES = new Set([
  "platzeo.de",
  "www.platzeo.de",
  "platzeo.rbm.systems",
  "localhost:3000",
]);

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

// Guest-account session cookie used for /my. Must mirror
// lib/guest-auth.ts GUEST_SESSION_COOKIE.
const GUEST_SESSION_COOKIE = "platzeo_guest_session";
const MY_PUBLIC_PREFIXES = ["/my/login", "/my/signup", "/my/magic"];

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
  const role = req.auth?.user?.role;

  if (pathname.startsWith("/platform")) {
    if (!isLoggedIn) return NextResponse.redirect(new URL("/login", req.url));
    if (role !== "platform_admin" && role !== "org_owner") {
      return NextResponse.redirect(new URL("/admin/dashboard", req.url));
    }
    return NextResponse.next();
  }

  if (pathname.startsWith("/admin")) {
    if (!isLoggedIn) return NextResponse.redirect(new URL("/login", req.url));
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
    if (role === "platform_admin" || role === "org_owner") {
      return NextResponse.redirect(new URL("/platform/restaurants", req.url));
    }
    return NextResponse.redirect(new URL("/admin/dashboard", req.url));
  }

  return NextResponse.next();
});

export default function middleware(req: NextRequest) {
  const hostname = req.headers.get("host") || "";
  const { pathname } = req.nextUrl;

  // Restaurant subdomain - handle BEFORE auth so req.nextUrl keeps the real
  // subdomain hostname. If handled inside auth(), req.nextUrl is normalised to
  // AUTH_URL (www.platzeo.de), making the rewrite cross-origin and causing a
  // redirect loop.
  if (!ROOT_HOSTNAMES.has(hostname)) {
    if (
      pathname.startsWith("/api") ||
      pathname.startsWith("/_next") ||
      pathname.startsWith("/logos") ||
      pathname.startsWith("/photos") ||
      pathname.startsWith("/uploads") ||
      pathname.startsWith("/my")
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

  // Main domain - auth-protected routes
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (mainDomainMiddleware as any)(req);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|logos/|photos/|uploads/).*)",
  ],
};
