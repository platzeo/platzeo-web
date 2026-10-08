import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { oauthAuthorizationCodes } from "@/lib/db/schema";
import { recordEvent, change } from "@/lib/events";
import { oauthBaseUrl } from "@/lib/oauth-clients";
import { connectChoices, signedInPerson } from "@/lib/oauth/connect";
import { htmlResponse, noticePage } from "@/lib/oauth/pages";
import { refusalResponse } from "@/lib/oauth/refusal";
import {
  codeCallback,
  errorCallback,
  forwardResponse,
  problemResponse,
  readAuthorizationRequest,
  wantsHtml,
} from "@/lib/oauth/request";
import { generateSecureToken, hashToken, safeEqual, appBaseUrl } from "@/lib/security";

// Where an authorization may be sent is decided in lib/oauth-clients.ts
// (`checkRedirectUri`); the rules are written down there. How a request is
// read, and what is answered when it is wrong: lib/oauth/request.ts.

const CSRF_COOKIE = "oauth_csrf";

/**
 * GET /api/oauth/authorize
 * Where an application sends the browser to start. Checks the request, sends
 * a person who is not signed in to the login and back, then hands over to
 * the consent page.
 *
 * A request that is wrong gets a German page in a browser (with the way back
 * to the application when its redirect URI is valid) and the OAuth error as
 * JSON otherwise, both with status 400.
 */
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const read = await readAuthorizationRequest((name) => searchParams.get(name), { fromApplication: true });
  if (!read.ok) return problemResponse(request, read.problem);
  const authorization = read.request;

  const person = await signedInPerson();
  if (!person) {
    // Build the callback URL from the configured bases - never trust Host.
    const back = new URL("/api/oauth/authorize", oauthBaseUrl());
    for (const [k, v] of searchParams.entries()) back.searchParams.set(k, v);
    const loginUrl = new URL("/login", appBaseUrl());
    loginUrl.searchParams.set("callbackUrl", back.toString());
    return Response.redirect(loginUrl.toString());
  }

  // The consent page looks the client up itself and decides who may connect
  // which restaurant; nothing it shows is taken from the query as given.
  const consentUrl = new URL("/api/oauth/consent", oauthBaseUrl());
  consentUrl.searchParams.set("client_id", authorization.client.clientId);
  consentUrl.searchParams.set("redirect_uri", authorization.redirectUri);
  consentUrl.searchParams.set("code_challenge", authorization.codeChallenge);
  consentUrl.searchParams.set("scope", authorization.scopes.join(" "));
  if (authorization.state) consentUrl.searchParams.set("state", authorization.state);

  // Seed a CSRF token in a cookie; the consent form echoes it back.
  const csrfToken = generateSecureToken(24);
  const cookieStore = await cookies();
  cookieStore.set(CSRF_COOKIE, csrfToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  consentUrl.searchParams.set("csrf", csrfToken);

  return Response.redirect(consentUrl.toString());
}

/** A form post that cannot be used: the page ran out, or it was not ours. */
function stale(request: Request, description: string, status = 400): Response {
  if (!wantsHtml(request)) {
    return Response.json(
      { error: "invalid_request", error_description: description },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
  return htmlResponse(
    noticePage({
      title: "Diese Seite ist nicht mehr gültig",
      paragraphs: [
        "Die Zustimmung wurde bereits abgeschickt oder die Seite war zu lange geöffnet.",
        "Schließen Sie dieses Fenster und starten Sie die Verbindung auf Ihrer Website erneut.",
      ],
      technical: `invalid_request: ${description}`,
    }),
    status,
  );
}

/**
 * POST /api/oauth/authorize
 * The consent form: "Erlauben" or "Ablehnen". Writes the authorization code
 * (once per form: the CSRF value is used up) and sends the browser on to the
 * application.
 *
 * The answer is a small page that navigates to the application's site, not a
 * redirect: see `forwardPage` in lib/oauth/pages.ts (finding MA-01). The
 * target is in the page's link `#go`.
 */
export async function POST(request: NextRequest) {
  const person = await signedInPerson();
  if (!person) return stale(request, "Not signed in", 401);

  let body: FormData;
  try {
    body = await request.formData();
  } catch {
    return stale(request, "The body must be a form");
  }
  const field = (name: string): string | null => {
    const value = body.get(name);
    return typeof value === "string" ? value : null;
  };

  if (!field("client_id") || !field("redirect_uri") || !field("code_challenge")) {
    return stale(request, "Missing required parameters");
  }

  // CSRF: require a matching token from the cookie set during GET above.
  const cookieStore = await cookies();
  const csrfCookie = cookieStore.get(CSRF_COOKIE)?.value;
  const submittedCsrf = field("csrf") ?? "";
  if (!csrfCookie || !submittedCsrf || !safeEqual(csrfCookie, submittedCsrf)) {
    return stale(request, "CSRF check failed");
  }
  cookieStore.delete(CSRF_COOKIE);

  // Client, redirect target, challenge and scope again: the hidden form
  // fields could have been changed on the way.
  const read = await readAuthorizationRequest(field, { fromApplication: false });
  if (!read.ok) return problemResponse(request, read.problem);
  const authorization = read.request;
  const host = authorization.redirect.displayHost;

  if (field("action") === "deny") {
    return forwardResponse(
      errorCallback(authorization.redirect, "access_denied", "User denied the authorization request", authorization.state),
      host,
    );
  }

  // The restaurant the person chose on the page. It must be one they may
  // connect an application for, whatever the form says.
  const choices = await connectChoices(person);
  const wanted = field("restaurant_id");
  const restaurant = wanted
    ? choices.allowed.find((r) => r.id === wanted)
    : (choices.allowed.find((r) => r.id === choices.activeId) ??
      (choices.allowed.length === 1 ? choices.allowed[0] : undefined));
  if (!restaurant) return refusalResponse(request, authorization, person, choices);

  // Generate authorization code; persist only SHA-256(code) in DB.
  const code = generateSecureToken(32);
  await db.insert(oauthAuthorizationCodes).values({
    codeHash: hashToken(code),
    clientId: authorization.client.clientId,
    userId: person.id,
    codeChallenge: authorization.codeChallenge,
    redirectUri: authorization.redirectUri,
    scope: authorization.scopes.join(" "),
    restaurantId: restaurant.id,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });

  // Audit: the person connected the application. Scopes only, never the code.
  await recordEvent(
    { user: person },
    {
      action: "oauth.granted",
      restaurantId: restaurant.id,
      organisationId: restaurant.orgId,
      entity: {
        type: "oauth_client",
        id: authorization.client.clientId,
        label: `${authorization.client.name} (${host})`,
      },
      changes: change("scopes", null, authorization.scopes),
    },
  );

  return forwardResponse(codeCallback(authorization.redirect, code, authorization.state), host);
}
