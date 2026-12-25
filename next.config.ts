import { execFileSync } from "node:child_process";
import type { NextConfig } from "next";

// Content-Security-Policy shared by every response. Notes:
//  - CSP is intentionally pragmatic: Next.js inlines scripts, and tightening
//    further (nonces, strict-dynamic) requires coordinated changes.
//  - Fonts: every font is a file of this app (next/font for the UI, the five
//    booking-page fonts in components/booking/fonts), so style-src and
//    font-src name no other host. Keep it that way: a font host would see the
//    IP address of every guest who opens a booking page or an embed.
//  - frame-ancestors is the only directive that differs between the normal
//    app and the embed widget, hence the parameter.
//  - script-src keeps 'unsafe-inline' (M-042): Next writes the data of every
//    page into inline scripts, and so do the pages themselves (the language
//    of the booking pages). Without it a policy needs a nonce per request,
//    which makes every page dynamic and uncacheable; that was decided
//    against for now. 'unsafe-eval' is only for the dev server (its hot
//    reload evaluates code); the production build does not need it.
const SCRIPT_EVAL = process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'";

// The pages on which a guest can leave a card or pay (lib/payments). Stripe's
// script and frames are allowed there and nowhere else.
const STRIPE_SCRIPTS = " https://js.stripe.com https://*.js.stripe.com";
const STRIPE_FRAMES = `frame-src 'self'${STRIPE_SCRIPTS} https://hooks.stripe.com; `;

function buildCsp(frameAncestors: string, payments = false): string {
  return (
    "default-src 'self'; " +
    `script-src 'self' 'unsafe-inline'${SCRIPT_EVAL}${payments ? STRIPE_SCRIPTS : ""}; ` +
    (payments ? STRIPE_FRAMES : "") +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https:; " +
    "font-src 'self' data:; " +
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

const paymentHeaders = [{ key: "Content-Security-Policy", value: buildCsp("'none'", true) }];

// A restaurant's own host, as proxy.ts sees it: the booking page is `/` there.
// On the root hosts `/` is the marketing site and stays closed.
const TENANT_HOST = "(?!www\\.|mcp\\.|oauth\\.)[^.]+\\.(?:platzeo\\.de|localhost)";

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

/**
 * The commit this build is made from, for the error reports
 * (lib/error-report). Read while building and compiled in: the server has
 * the build and no repository.
 */
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: __dirname, stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

/** Hosts of ours; every other one is a restaurant's own name (lib/custom-domain). */
const OWN_HOSTS = "(?:.*\\.)?(?:platzeo\\.de|platzeo\\.rbm\\.systems|localhost)";

const nextConfig: NextConfig = {
  env: { PLATZEO_RELEASE: commit() },
  turbopack: {
    root: __dirname,
  },
  // Reads its own files at run time (lib/vouchers/pdf.ts).
  serverExternalPackages: ["pdfkit"],
  // No "X-Powered-By: Next.js" on every answer (M-042).
  poweredByHeader: false,
  experimental: {
    // The server's code keeps its function names: an error report without
    // them says "chunk 9536, line 1". Nobody downloads that code.
    serverMinification: false,
    // The largest body Next buffers for proxy.ts and hands on to a route.
    // Same number as PROXY_BODY_LIMIT_BYTES in lib/body-limit.ts, above
    // which proxy.ts answers 413 (S2CJ-1); a unit test compares the two.
    proxyClientMaxBodySize: 10 * 1024 * 1024,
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
        // The booking page of a restaurant, with the card or deposit in its
        // last step, and the payment page an embed opens. After the baseline
        // rule: the last rule wins for a header that two rules set.
        source: "/",
        has: [{ type: "host", value: TENANT_HOST }],
        headers: paymentHeaders,
      },
      {
        source: "/pay",
        has: [{ type: "host", value: TENANT_HOST }],
        headers: paymentHeaders,
      },
      // The offer from a waitlist asks for the card on its own page.
      {
        source: "/manage/waitlist",
        has: [{ type: "host", value: TENANT_HOST }],
        headers: paymentHeaders,
      },
      {
        source: "/gutschein",
        has: [{ type: "host", value: TENANT_HOST }],
        headers: paymentHeaders,
      },
      // The door and the till: these pages read codes with the camera.
      ...["/admin/events/checkin", "/admin/vouchers"].map((source) => ({
        source,
        headers: [{ key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" }],
      })),
      // The same pages under a restaurant's own name.
      ...["/", "/pay", "/manage/waitlist", "/gutschein"].map((source) => ({
        source,
        missing: [{ type: "host" as const, value: OWN_HOSTS }],
        headers: paymentHeaders,
      })),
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
      {
        // The widget loader runs on other people's websites.
        // - Any origin may read it. Without that, a tag with `crossorigin`
        //   or `type="module"` was refused by the browser, and a site that
        //   demands CORP for everything it embeds could not load it.
        // - One hour in the browser instead of a request on every page view
        //   (public files are served with max-age=0). Not longer: a fix to
        //   the loader has to reach every website within the hour.
        source: "/widget.js",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
          { key: "Cache-Control", value: "public, max-age=3600" },
        ],
      },
      {
        // Everything in the uploads folder is a file somebody else wrote.
        // Opened as a page it gets a policy that lets nothing run, whatever
        // its name says. This is the rule that holds when the name is
        // written with percent-escapes (`logo%2Esvg`, `logo.sv%67`): the
        // pattern for SVG files below is matched against the address as it
        // was sent and misses those, while the file is served all the same
        // (finding VG-04). An <img> or a CSS background is not affected.
        source: "/uploads/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        // A menu as a PDF (lib/menu-file.ts), for guests to read in the
        // browser. Chrome's viewer does not open in a sandbox. The type is
        // fixed to application/pdf and `nosniff` holds, so it is never a page;
        // a name written with escapes keeps the rule above.
        source: "/uploads/:restaurant/menu.pdf",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        // Attachments of support requests, passed through from the helpdesk
        // (app/api/admin/support/.../attachments): files somebody else
        // wrote, so the same policy as an upload. The route sets it too,
        // but the shared policy above would replace it.
        source: "/api/admin/support/tickets/:id/attachments/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        // SVG files in the uploads folder. Nothing can upload one any more
        // (app/api/admin/upload converts to WebP), but old ones may still be
        // there, and an SVG opened as a page runs its scripts in our origin.
        // So: a download instead of a page, and a policy that lets nothing
        // run even if a browser shows it anyway. An <img> or a CSS background
        // is not affected by either header, so an old SVG logo still shows.
        // This rule has to be here and not only in app/uploads: a file that
        // was on disk when the server started is served straight from
        // public/ and never reaches that route. It comes last because the
        // last rule wins for a header that two rules set.
        source: "/uploads/:file(.*\\.[sS][vV][gG])",
        headers: [
          { key: "Content-Disposition", value: "attachment" },
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        // Under a restaurant's own name the promise to use https covers that
        // name only and ends after a day. The one above includes every name
        // below it for two years: with alte-muehle.de as the booking page it
        // would take shop.alte-muehle.de off the web, and stay when the name
        // goes back to another server.
        source: "/:path*",
        missing: [{ type: "host", value: OWN_HOSTS }],
        headers: [{ key: "Strict-Transport-Security", value: "max-age=86400" }],
      },
    ];
  },
  async redirects() {
    return [
      // The status page lives on its own server (repository
      // rathlinus/platzeo-status), so it stays up when this app does not.
      { source: "/status", destination: "https://status.platzeo.de/", permanent: false },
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
