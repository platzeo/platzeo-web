import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";

// Hostnames that serve the main app (admin/platform/login)
const ROOT_HOSTNAMES = new Set([
  "platzeo.de",
  "www.platzeo.de",
  "platzeo.rbm.systems",
  "localhost:3000",
]);

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const hostname = req.headers.get("host") || "";

  // Restaurant subdomain — e.g. bella-italia.platzeo.de
  if (!ROOT_HOSTNAMES.has(hostname)) {
    // Pass API routes and static assets through unchanged
    if (
      pathname.startsWith("/api") ||
      pathname.startsWith("/_next") ||
      pathname.startsWith("/logos") ||
      pathname.startsWith("/photos") ||
      pathname.startsWith("/uploads")
    ) {
      return NextResponse.next();
    }

    // Rewrite / and /verify to /{slug} and /{slug}/verify
    const slug = hostname.split(".")[0];
    const url = req.nextUrl.clone();
    url.pathname = `/${slug}${pathname === "/" ? "" : pathname}`;
    return NextResponse.rewrite(url);
  }

  // On production main domain, redirect restaurant slug paths to subdomains
  if (hostname === "www.platzeo.de" || hostname === "platzeo.de") {
    const firstSegment = pathname.split("/")[1];
    const SYSTEM_PREFIXES = [
      "", "admin", "platform", "login", "signup", "forgot-password",
      "reset-password", "invite", "api", "_next", "logos", "photos",
      "uploads", "verify",
    ];
    if (firstSegment && !SYSTEM_PREFIXES.includes(firstSegment)) {
      const rest = pathname.slice(firstSegment.length + 1);
      return NextResponse.redirect(
        `https://${firstSegment}.platzeo.de${rest || "/"}`,
        { status: 301 }
      );
    }
  }

  // Main domain — auth-protected routes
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

  if (pathname === "/login" && isLoggedIn) {
    if (role === "platform_admin" || role === "org_owner") {
      return NextResponse.redirect(new URL("/platform/restaurants", req.url));
    }
    return NextResponse.redirect(new URL("/admin/dashboard", req.url));
  }

  return NextResponse.next();
});

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|logos/|photos/|uploads/).*)",
  ],
};
