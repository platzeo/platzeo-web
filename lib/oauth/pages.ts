/**
 * The pages a person sees while connecting an application: consent, "you
 * cannot connect here", "this request is broken", and the short page that
 * sends the browser on to the application's site.
 *
 * They are plain HTML answers of route handlers, so they can carry any status
 * and work on the OAuth host, where only /api, /_next and /logos are routed
 * (proxy.ts). That is also why the fonts come from /api/oauth/fonts: the same
 * files the rest of the app uses, served by this app, never by a font host.
 *
 * Every value that reaches these templates is escaped here. Nothing is taken
 * from the query string as text to show except through `escapeHtml`.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const FONT_BASE = "/api/oauth/fonts";
// The unicode ranges are the ones next/font uses for the same files.
const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF";

function fontFace(family: string, weight: string, file: string, range: string): string {
  return `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url(${FONT_BASE}/${file}) format('woff2');unicode-range:${range}}`;
}

const STYLE = `
${fontFace("Inter", "100 900", "inter-latin.woff2", LATIN)}
${fontFace("Inter", "100 900", "inter-latin-ext.woff2", LATIN_EXT)}
${fontFace("Manrope", "200 800", "manrope-latin.woff2", LATIN)}
${fontFace("Manrope", "200 800", "manrope-latin-ext.woff2", LATIN_EXT)}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f7f9fb;color:#191c1e;min-height:100vh;display:flex;justify-content:center;padding:40px 16px;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;font-size:15px;line-height:1.55}
main{width:100%;max-width:440px}
.logo{display:block;height:36px;width:auto;margin:0 0 40px}
h1{font-family:'Manrope',sans-serif;font-size:24px;line-height:1.25;font-weight:700;overflow-wrap:anywhere}
h2{font-size:14px;font-weight:600;margin:28px 0 8px}
p{margin-top:12px;color:#3f484f}
p.lead{color:#191c1e;font-size:16px;margin-top:10px;overflow-wrap:anywhere}
strong{color:#191c1e;font-weight:600}
.who{font-size:14px;margin-top:20px;overflow-wrap:anywhere}
ul.plain{list-style:none}
ul.plain li{padding:6px 0;color:#191c1e}
ul.plain li span{display:block;font-size:13px;color:#3f484f}
fieldset{border:0;margin-top:4px}
label.choice{display:flex;gap:12px;align-items:flex-start;padding:10px 12px;margin:0 -12px;border-radius:8px;cursor:pointer;color:#191c1e}
label.choice:hover{background:#eef2f5}
label.choice input{margin-top:4px;accent-color:#14422b;width:16px;height:16px;flex-shrink:0}
label.choice span span{display:block;font-size:13px;color:#3f484f}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:32px}
.btn{flex:1 1 140px;display:inline-block;text-align:center;text-decoration:none;padding:12px 18px;border-radius:6px;font:inherit;font-size:15px;font-weight:500;cursor:pointer;border:0}
.btn-primary{background:#14422b;color:#fff}
.btn-primary:hover{background:#0f3321}
.btn-quiet{background:#e6eaee;color:#191c1e}
.btn-quiet:hover{background:#dce1e6}
.btn:focus-visible,label.choice:focus-within,a:focus-visible{outline:2px solid #14422b;outline-offset:2px}
.fine{font-size:13px;margin-top:28px}
.tech{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:#5c666d;margin-top:24px;overflow-wrap:anywhere}
a{color:#14422b}
`;

function shell(title: string, body: string, head = ""): string {
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="robots" content="noindex"/>
<title>${escapeHtml(title)} – Platzeo</title>
${head}<style>${STYLE}</style>
</head>
<body>
<main>
<img class="logo" src="/logos/platzeo-header.svg" alt="Platzeo"/>
${body}
</main>
</body>
</html>`;
}

/** Headers of every page here: never cached, and the address stays here. */
export function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // The address of these pages carries the request's parameters.
      "Referrer-Policy": "no-referrer",
    },
  });
}

// ── Consent ───────────────────────────────────────────────────────

export type ConsentScope = { label: string; description: string };
export type ConsentRestaurant = { id: string; name: string; city: string | null };

export function consentPage(data: {
  clientName: string;
  /** The application registered itself: the name is its own claim. */
  nameIsClaimed?: boolean;
  /** An AI assistant asks for the MCP server, not a website for the API. */
  assistant?: boolean;
  siteHost: string;
  /** One site among many (the WordPress plugin) or a registered address. */
  anySite: boolean;
  person: { name: string; email: string };
  scopes: ConsentScope[];
  /** At least one. The first one is preselected. */
  restaurants: ConsentRestaurant[];
  preselectedId: string;
  /** Hidden fields, posted back unchanged. */
  fields: Record<string, string>;
}): string {
  const single = data.restaurants.length === 1 ? data.restaurants[0] : null;
  const hidden = Object.entries(data.fields)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}"/>`)
    .join("\n");

  const where = single
    ? `<input type="hidden" name="restaurant_id" value="${escapeHtml(single.id)}"/>`
    : `<h2 id="restaurant-label">Für welches Restaurant?</h2>
<fieldset aria-labelledby="restaurant-label">
${data.restaurants
  .map(
    (r) => `<label class="choice"><input type="radio" name="restaurant_id" value="${escapeHtml(r.id)}"${r.id === data.preselectedId ? " checked" : ""} required/><span>${escapeHtml(r.name)}${r.city ? `<span>${escapeHtml(r.city)}</span>` : ""}</span></label>`,
  )
  .join("\n")}
</fieldset>`;

  const target = single ? `<strong>${escapeHtml(single.name)}</strong>` : "eines Ihrer Restaurants";

  const body = `<h1>${escapeHtml(data.clientName)} verbinden</h1>
<p class="lead">${data.anySite ? "Die Website" : "Die Anwendung mit der Adresse"} <strong data-testid="oauth-site-host">${escapeHtml(data.siteHost)}</strong> möchte auf ${target} bei Platzeo zugreifen.</p>
${data.nameIsClaimed ? `<p data-testid="oauth-claimed-name">Den Namen „${escapeHtml(data.clientName)}“ hat die Anwendung selbst angegeben. Verlassen Sie sich auf die Adresse.</p>` : ""}
<p class="who">Sie sind angemeldet als ${escapeHtml(data.person.name)} (${escapeHtml(data.person.email)}).</p>
<form action="/api/oauth/authorize" method="POST">
${hidden}
${where}
<h2>Die Anwendung darf</h2>
<ul class="plain">
${data.scopes.map((s) => `<li>${escapeHtml(s.label)}<span>${escapeHtml(s.description)}</span></li>`).join("\n")}
</ul>
<div class="actions">
<button type="submit" name="action" value="deny" class="btn btn-quiet">Ablehnen</button>
<button type="submit" name="action" value="approve" class="btn btn-primary">Erlauben</button>
</div>
</form>
${data.assistant ? `<p class="fine">Die Anwendung arbeitet in Ihrem Namen und mit Ihren Rechten. Was sie über Platzeo liest, auch Namen und Kontaktdaten Ihrer Gäste, geht an den Anbieter der Anwendung.</p>` : ""}
<p class="fine">Erlauben Sie den Zugriff nur, wenn Sie die Verbindung gerade selbst ${data.assistant ? "in dieser Anwendung" : "auf dieser Website"} gestartet haben. Danach geht es zurück zu ${escapeHtml(data.siteHost)}. Sie können die Verbindung jederzeit in Platzeo unter Einstellungen, „Verbundene Anwendungen“, trennen. Sie endet auch, wenn Sie das Team des Restaurants verlassen oder Ihr Passwort ändern, und nach zwölf Monaten ohne Nutzung.</p>`;
  return shell("Anwendung verbinden", body);
}

// ── Notices ───────────────────────────────────────────────────────

/**
 * A page that ends the attempt: who cannot connect and why, or what is wrong
 * with the request. `back` is the way to the application with an OAuth error
 * it can handle; it is only ever built from a validated redirect URI.
 */
export function noticePage(data: {
  title: string;
  /** Paragraphs, already escaped where they carry values. */
  paragraphs: string[];
  back?: { href: string; host: string } | null;
  /** For the developer of the application, e.g. `invalid_scope: …`. */
  technical?: string | null;
}): string {
  const body = `<h1>${escapeHtml(data.title)}</h1>
${data.paragraphs.map((p, i) => `<p${i === 0 ? ' class="lead"' : ""}>${p}</p>`).join("\n")}
${data.back ? `<div class="actions"><a class="btn btn-primary" href="${escapeHtml(data.back.href)}">Zurück zu ${escapeHtml(data.back.host)}</a></div>` : ""}
${data.technical ? `<p class="tech">${escapeHtml(data.technical)}</p>` : ""}`;
  return shell(data.title, body);
}

// ── On to the application ─────────────────────────────────────────

/**
 * Sends the browser to the application's site after "Erlauben" or
 * "Ablehnen".
 *
 * Why a page and not a 303: the site-wide policy `form-action 'self'`
 * (next.config.ts) also covers the redirects that follow a form post, so
 * Chromium refused a redirect from the consent form to the customer's site
 * and both buttons did nothing (finding MA-01). A page that was delivered by
 * the form post and then navigates is not a form submission any more. The
 * policy stays as strict as it is for the rest of the site.
 *
 * `href` must come from a validated redirect URI.
 */
export function forwardPage(data: { href: string; host: string }): string {
  const json = JSON.stringify(data.href).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  const body = `<h1>Einen Moment …</h1>
<p class="lead">Sie werden zu <strong>${escapeHtml(data.host)}</strong> zurückgeleitet.</p>
<div class="actions"><a class="btn btn-primary" id="go" href="${escapeHtml(data.href)}">Weiter zu ${escapeHtml(data.host)}</a></div>
<script>location.replace(${json});</script>`;
  return shell(
    "Weiterleitung",
    body,
    `<meta http-equiv="refresh" content="1;url=${escapeHtml(data.href)}"/>\n`,
  );
}
