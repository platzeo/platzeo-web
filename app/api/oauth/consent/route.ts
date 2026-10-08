import { type NextRequest } from "next/server";
import { authorize } from "@/lib/permissions/authorize";
import { OAUTH_SCOPES, parseRequestedScopes } from "@/lib/permissions/oauth-scopes";
import {
  checkRedirectUri,
  getOAuthClient,
  isValidCodeChallenge,
  oauthBaseUrl,
} from "@/lib/oauth-clients";
import { appBaseUrl } from "@/lib/security";

function errorPage(message: string, status: number): Response {
  return new Response(`<html><body><p>${message}</p></body></html>`, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export async function GET(request: NextRequest) {
  const ctx = await authorize("integrations.oauth.authorize");

  if (ctx instanceof Response && ctx.status === 401) {
    // Both URLs come from configuration, never from the Host or
    // X-Original-URI headers of the request.
    const currentUrl = new URL("/api/oauth/consent", oauthBaseUrl());
    currentUrl.search = request.nextUrl.search;
    const loginUrl = new URL("/login", appBaseUrl());
    loginUrl.searchParams.set("callbackUrl", currentUrl.toString());
    return Response.redirect(loginUrl.toString());
  }
  if (ctx instanceof Response) {
    return errorPage(
      "Sie d&uuml;rfen f&uuml;r dieses Restaurant keine externen Anwendungen verbinden. Bitte wenden Sie sich an die Inhaberin oder den Inhaber.",
      403,
    );
  }

  const searchParams = request.nextUrl.searchParams;
  const clientId = searchParams.get("client_id") || "";
  const redirectUri = searchParams.get("redirect_uri") || "";
  const codeChallenge = searchParams.get("code_challenge") || "";
  const scope = searchParams.get("scope") || "";
  const state = searchParams.get("state") || "";
  const csrf = searchParams.get("csrf") || "";

  if (!clientId || !redirectUri || !isValidCodeChallenge(codeChallenge)) {
    return errorPage("Ung&uuml;ltige Autorisierungsanfrage.", 400);
  }

  // The page shows what is registered for the client and where the access
  // really goes; nothing of that is taken from the query string as given.
  const client = await getOAuthClient(clientId);
  const redirect = client ? checkRedirectUri(client, redirectUri) : null;
  if (!client || !redirect?.ok) {
    return errorPage(
      "Ung&uuml;ltige Autorisierungsanfrage: Die Anwendung oder ihre R&uuml;cksprungadresse ist nicht zugelassen.",
      400,
    );
  }
  const clientName = client.name;
  const siteHost = redirect.displayHost;

  // Only scopes we know are ever shown or granted.
  const requested = parseRequestedScopes(scope);
  if (!requested.ok || requested.scopes.length === 0) {
    return errorPage("Ung&uuml;ltige Autorisierungsanfrage: unbekannter Zugriffsumfang.", 400);
  }
  const scopes = requested.scopes;
  const userName = `${ctx.user.firstName} ${ctx.user.lastName}`;
  const userEmail = ctx.user.email;
  const initials = `${ctx.user.firstName?.[0] || ""}${ctx.user.lastName?.[0] || ""}`;
  const restaurantName = ctx.restaurant.name;

  const scopeListHtml = scopes
    .map((s) => {
      const info = OAUTH_SCOPES[s];
      return `
        <li style="display:flex;align-items:flex-start;gap:12px;font-size:14px">
          <svg style="width:20px;height:20px;color:#14422b;margin-top:2px;flex-shrink:0" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"/>
          </svg>
          <div>
            <p style="font-weight:500;color:#191c1e;margin:0">${escapeHtml(info?.label || s)}</p>
            ${info?.description ? `<p style="font-size:12px;color:#3f484f;margin:4px 0 0">${escapeHtml(info.description)}</p>` : ""}
          </div>
        </li>`;
    })
    .join("");

  const html = `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <meta name="robots" content="noindex"/>
  <title>Autorisierung - platzeo</title>
  <link rel="preconnect" href="https://fonts.googleapis.com"/>
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous"/>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Manrope:wght@600;700&display=swap" rel="stylesheet"/>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      background: #f7f9fb;
      color: #191c1e;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    .container { width: 100%; max-width: 420px; }
    .logo { display: flex; justify-content: center; margin-bottom: 40px; }
    .logo img { height: 48px; width: auto; }
    .card {
      background: #ffffff;
      border-radius: 16px;
      border: 1px solid #bec8cf;
      padding: 32px 28px;
      box-shadow: 0px 12px 32px rgba(25, 28, 30, 0.06);
    }
    .header { text-align: center; margin-bottom: 28px; }
    .icon-circle {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 56px; height: 56px;
      border-radius: 50%;
      background: #f0f4f7;
      margin-bottom: 20px;
    }
    .icon-circle svg { width: 28px; height: 28px; }
    h1 {
      font-family: 'Manrope', sans-serif;
      font-size: 20px;
      font-weight: 700;
      color: #191c1e;
    }
    .subtitle { font-size: 14px; color: #3f484f; margin-top: 6px; }
    .site {
      font-family: 'Manrope', sans-serif;
      font-size: 18px;
      font-weight: 700;
      color: #191c1e;
      margin-top: 6px;
      overflow-wrap: anywhere;
    }
    .user-info {
      display: flex;
      align-items: center;
      gap: 12px;
      background: #f0f4f7;
      border-radius: 12px;
      padding: 12px 16px;
      margin-bottom: 24px;
    }
    .avatar {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 40px; height: 40px;
      border-radius: 50%;
      background: #14422b;
      color: #fff;
      font-size: 14px;
      font-weight: 600;
      flex-shrink: 0;
      letter-spacing: 0.02em;
    }
    .user-name { font-size: 14px; font-weight: 500; color: #191c1e; }
    .user-email { font-size: 12px; color: #3f484f; margin-top: 1px; }
    .scopes-label {
      font-size: 11px;
      font-weight: 600;
      color: #6f797f;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 14px;
    }
    .scopes-list { list-style: none; margin-bottom: 28px; }
    .scopes-list li + li { margin-top: 10px; }
    .actions { display: flex; gap: 12px; }
    .btn {
      flex: 1;
      padding: 12px 16px;
      border-radius: 12px;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      border: none;
      transition: all 0.15s ease;
    }
    .btn-deny {
      background: transparent;
      border: 1px solid #bec8cf;
      color: #191c1e;
    }
    .btn-deny:hover { background: #f0f4f7; border-color: #6f797f; }
    .btn-approve {
      background: #14422b;
      color: #fff;
    }
    .btn-approve:hover { background: #0f3321; }
    .fine-print {
      font-size: 11px;
      color: #6f797f;
      text-align: center;
      margin-top: 20px;
      line-height: 1.6;
    }
    .fine-print strong { color: #3f484f; }
  </style>
</head>
<body>
  <div class="container">
    <div class="logo">
      <img src="https://www.platzeo.de/logos/platzeo-header.svg" alt="platzeo"/>
    </div>
    <div class="card">
      <div class="header">
        <div class="icon-circle">
          <svg viewBox="0 0 122.5 122.5" width="30" height="30">
            <path fill="#464342" d="M8.7 61.3c0 20.4 11.9 38 29.1 46.3L13 39.6a52.4 52.4 0 0 0-4.3 21.7zm88.1-2.7c0-6.4-2.3-10.8-4.3-14.2-2.6-4.3-5.1-7.9-5.1-12.2 0-4.8 3.6-9.2 8.7-9.2h.7A52.5 52.5 0 0 0 61.3 8.7c-19.2 0-36.1 9.9-45.9 24.8l3.5.1c5.7 0 14.6-.7 14.6-.7 3-.2 3.3 4.2.4 4.5 0 0-3 .3-6.3.5l20 59.5 12-36-8.5-23.5c-3-.2-5.8-.5-5.8-.5-2.9-.2-2.6-4.7.4-4.5 0 0 9.1.7 14.4.7 5.7 0 14.6-.7 14.6-.7 3-.2 3.3 4.2.4 4.5 0 0-3 .3-6.3.5l19.8 59 5.5-18.3c2.4-7.6 4.2-13.1 4.2-17.8zM62.2 65.7l-16.5 47.8a52.7 52.7 0 0 0 32.4-1.2l-.3-.5-15.6-46.1zM107.1 36a49 49 0 0 1 .4 6.6c0 6.5-1.2 13.8-4.9 23l-19.6 56.6c19-11.1 31.8-31.8 31.8-55.8 0-11.2-2.9-21.7-7.7-30.8v.4z"/>
          </svg>
        </div>
        <h1>${escapeHtml(clientName)}</h1>
        <p class="subtitle">${redirect.anySite ? "auf der Website" : "mit der R&uuml;cksprungadresse"}</p>
        <p class="site" data-testid="oauth-site-host">${escapeHtml(siteHost)}</p>
        <p class="subtitle">möchte auf ${escapeHtml(restaurantName)} bei Platzeo zugreifen</p>
      </div>

      <div class="user-info">
        <div class="avatar">${escapeHtml(initials)}</div>
        <div>
          <div class="user-name">${escapeHtml(userName)}</div>
          <div class="user-email">${escapeHtml(userEmail)}</div>
        </div>
      </div>

      ${scopes.length > 0 ? `
      <p class="scopes-label">Zugriff auf</p>
      <ul class="scopes-list">${scopeListHtml}</ul>
      ` : ""}

      <form action="/api/oauth/authorize" method="POST">
        <input type="hidden" name="client_id" value="${escapeHtml(clientId)}"/>
        <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}"/>
        <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}"/>
        <input type="hidden" name="scope" value="${escapeHtml(scopes.join(" "))}"/>
        <input type="hidden" name="state" value="${escapeHtml(state)}"/>
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}"/>
        <div class="actions">
          <button type="submit" name="action" value="deny" class="btn btn-deny">Ablehnen</button>
          <button type="submit" name="action" value="approve" class="btn btn-approve">Erlauben</button>
        </div>
      </form>

      <p class="fine-print">
        Mit &quot;Erlauben&quot; gestatten Sie <strong>${escapeHtml(siteHost)}</strong> den oben
        beschriebenen Zugriff auf ${escapeHtml(restaurantName)} und werden dorthin weitergeleitet.
        Erlauben Sie den Zugriff nur, wenn Sie die Verbindung gerade selbst auf dieser Website
        gestartet haben. Der Zugriff endet, wenn Sie das Team dieses Restaurants verlassen.
      </p>
    </div>
  </div>
</body>
</html>`;

  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
