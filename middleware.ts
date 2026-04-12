import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const isLoggedIn = !!req.auth;
  const role = req.auth?.user?.role;

  // Platform routes — require platform_admin or org_owner
  if (pathname.startsWith("/platform")) {
    if (!isLoggedIn) {
      return NextResponse.redirect(new URL("/login", req.url));
    }
    if (role !== "platform_admin" && role !== "org_owner") {
      return NextResponse.redirect(new URL("/admin/dashboard", req.url));
    }
    return NextResponse.next();
  }

  // Admin routes — require any authenticated user
  if (pathname.startsWith("/admin")) {
    if (!isLoggedIn) {
      return NextResponse.redirect(new URL("/login", req.url));
    }
    return NextResponse.next();
  }

  // Login page — redirect authenticated users to their dashboard
  if (pathname === "/login" && isLoggedIn) {
    if (role === "platform_admin" || role === "org_owner") {
      return NextResponse.redirect(new URL("/platform/restaurants", req.url));
    }
    return NextResponse.redirect(new URL("/admin/dashboard", req.url));
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/admin/:path*", "/platform/:path*", "/login"],
};
