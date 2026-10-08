import type { NextConfig } from "next";

// Content-Security-Policy shared by every response. Notes:
//  - CSP is intentionally pragmatic: Next.js inlines scripts, and tightening
//    further (nonces, strict-dynamic) requires coordinated changes.
//  - Google Fonts: the booking page / embed inject a
//    <link href="https://fonts.googleapis.com/…"> for the restaurant's chosen
//    font (lib/booking-styling.ts getFontHref), so the stylesheet host must be
//    in style-src and the font-file host in font-src. Self-hosting the fonts
//    would let us drop both again.
//  - frame-ancestors is the only directive that differs between the normal
//    app and the embed widget, hence the parameter.
function buildCsp(frameAncestors: string): string {
  return (
    "default-src 'self'; " +
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "img-src 'self' data: blob: https:; " +
    "font-src 'self' data: https://fonts.gstatic.com; " +
    "connect-src 'self' https:; " +
    `frame-ancestors ${frameAncestors}; ` +
    "base-uri 'self'; " +
    "form-action 'self'"
  );
}

// Baseline security headers applied to every response that isn't the embed
// widget. Notes:
//  - frame-ancestors 'none' blocks clickjacking of admin/auth pages.
//  - HSTS is gated on the browser only honouring it over https, so it is safe
//    to send in dev too.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: buildCsp("'none'") },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// Headers for the embeddable booking widget. Embedding on third-party sites
// is the product, so framing is allowed from anywhere: no X-Frame-Options at
// all (headers() can only add headers, so the baseline rule must simply not
// match these paths) and `frame-ancestors *` in the CSP.
const embedHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Content-Security-Policy", value: buildCsp("*") },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// Embed paths as seen by headers(). IMPORTANT: header rules are matched
// against the *incoming* request path, before proxy.ts rewrites tenant
// subdomains (`<slug>.platzeo.de/embed` -> `/<slug>/embed`). So on a tenant
// host the path is `/embed`, on root hosts (localhost, www) it is
// `/<slug>/embed`. Both shapes must be excluded from the baseline rule and
// covered by the embed rule, otherwise the widget ships `X-Frame-Options:
// DENY` and cannot be iframed (that was a live production bug).
const EMBED_PATH_EXCLUSION = "embed(?:/|$)|[^/]+/embed(?:/|$)";

const nextConfig: NextConfig = {
  turbopack: {
    root: __dirname,
  },
  // The test build (scripts/test-env.mjs) must not fail because a file that
  // is being edited does not type-check: `npm test` runs `tsc --noEmit` as its
  // own stage and reports that separately. Every other build still checks.
  typescript: {
    ignoreBuildErrors: process.env.PLATZEO_TEST_BUILD === "1",
  },
  async headers() {
    return [
      {
        // Apply baseline security headers everywhere except the embeddable
        // widget and public booking API (handled below with their own rules).
        // Negative lookahead: `/embed` (tenant host, pre-rewrite path) and
        // `/<slug>/embed` (root host) are excluded; `/embedx`, `/a/b/embed`
        // etc. still get the baseline.
        source: `/((?!${EMBED_PATH_EXCLUSION}|api/booking).*)`,
        headers: securityHeaders,
      },
      {
        // Embed on a tenant subdomain: incoming path is `/embed` (proxy.ts
        // rewrites it to `/<slug>/embed` afterwards).
        source: "/embed",
        headers: embedHeaders,
      },
      {
        // Embed on a root host (localhost dev, or www before the 301 to the
        // subdomain).
        source: "/:slug/embed",
        headers: embedHeaders,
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
