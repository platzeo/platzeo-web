import type { NextConfig } from "next";

// Baseline security headers applied to every response that isn't the embed
// widget. Notes:
//  - frame-ancestors 'none' blocks clickjacking of admin/auth pages.
//  - CSP is intentionally pragmatic: Next.js inlines scripts, and tightening
//    further (nonces, strict-dynamic) requires coordinated changes.
//  - HSTS is gated on the browser only honouring it over https, so it is safe
//    to send in dev too.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value:
      "default-src 'self'; " +
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
      "style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob: https:; " +
      "font-src 'self' data:; " +
      "connect-src 'self' https:; " +
      "frame-ancestors 'none'; " +
      "base-uri 'self'; " +
      "form-action 'self'",
  },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  turbopack: {
    root: __dirname,
  },
  async headers() {
    return [
      {
        // Apply baseline security headers everywhere except the embeddable
        // widget and public booking API (handled below with their own rules).
        source: "/((?!.*\\/embed|api/booking).*)",
        headers: securityHeaders,
      },
      {
        source: "/:slug/embed",
        headers: [
          { key: "X-Frame-Options", value: "ALLOWALL" },
          { key: "Content-Security-Policy", value: "frame-ancestors *" },
        ],
      },
      {
        // Public booking API is intentionally cross-origin, but we do NOT
        // allow credentials and only permit minimal methods. Origin is
        // reflected via `Vary: Origin` so caches don't cross-contaminate.
        source: "/api/booking/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET, POST, OPTIONS" },
          { key: "Access-Control-Allow-Headers", value: "Content-Type" },
          { key: "Access-Control-Max-Age", value: "600" },
          { key: "Vary", value: "Origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      // Salvage passes issued before the webServiceURL fix: they baked in
      // `.../apple-webservice/v1` as the base and Apple Wallet appends
      // `/v1/...`, producing `/v1/v1/...`. Map those back to the real routes
      // so already-installed passes keep getting updates.
      {
        source: "/api/loyalty/apple-webservice/v1/v1/:path*",
        destination: "/api/loyalty/apple-webservice/v1/:path*",
      },
    ];
  },
};

export default nextConfig;
