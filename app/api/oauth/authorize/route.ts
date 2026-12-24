import { createHmac } from "crypto";
import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { oauthAuthorizationCodes } from "@/lib/db/schema";
import { oauthBaseUrl } from "@/lib/oauth-clients";
import { connectChoices, signedInPerson } from "@/lib/oauth/connect";
import { htmlResponse, noticePage } from "@/lib/oauth/pages";
import { signInPath } from "@/lib/permissions/identity";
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
 * The authorization code of a consent form, derived from the value the form
 * carries. A form that is posted twice (a double click on "Erlauben" with a
 * slow network: both requests carry the cookie) therefore gets the same code
 * twice, and the database holds one row for it (`consent_key`, finding
 * V2M-O1). Without the server's secret nobody can compute the code from the
 * form value, which the page and the address bar show.
 */
function consentCode(csrf: string): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", secret).update(`oauth-authorization-code:${csrf}`).digest("base64url");
}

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
    const loginUrl = new URL(await signInPath(back.toString()), appBaseUrl());
    return Response.redirect(loginUrl.toString());
  }

  // The consent page looks the client up itself and decides who may connect
  // which restaurant; nothing it shows is taken from the query as given.
  const consentUrl = new URL("/api/oauth/consent", oauthBaseUrl());
  consentUrl.searchParams.set("client_id", authorization.client.clientId);
  consentUrl.searchParams.set("redirect_uri", authorization.redirectUri);
  consentUrl.searchParams.set("code_challenge", authorization.codeChallenge);
  consentUrl.searchParams.set("scope", authorization.scopes.join(" "));
  if (authorization.resource) consentUrl.searchParams.set("resource", authorization.resource);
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
 * (one per form, however often the form is posted) and sends the browser on
 * to the application. Once the application has exchanged the code, the form
 * is used up and a further post gets the "no longer valid" page.
 *
 * Nothing is written to the activity log here: a consent is not a
 * connection yet. "Anwendung verbunden" is recorded when the application
 * exchanges the code (app/api/oauth/token, finding V2M-O2).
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
  // The cookie stays until it runs out: the second request of a double
  // click must pass this check too, and gets the answer of the first.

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

  // One code per form; only SHA-256(code) is stored.
  const code = consentCode(submittedCsrf);
  const consentKey = hashToken(`oauth-consent:${submittedCsrf}`);
  const wantedRow = {
    codeHash: hashToken(code),
    clientId: authorization.client.clientId,
    userId: person.id,
    codeChallenge: authorization.codeChallenge,
    redirectUri: authorization.redirectUri,
    scope: authorization.scopes.join(" "),
    restaurantId: restaurant.id,
    resource: authorization.resource,
  };
  const inserted = await db
    .insert(oauthAuthorizationCodes)
    .values({ ...wantedRow, consentKey, expiresAt: new Date(Date.now() + 5 * 60 * 1000) })
    .onConflictDoNothing()
    .returning({ id: oauthAuthorizationCodes.id });
  if (inserted.length === 0) {
    // This form was posted before. The same answer again, as long as it is
    // the same consent and the application has not used the code.
    const [first] = await db
      .select()
      .from(oauthAuthorizationCodes)
      .where(eq(oauthAuthorizationCodes.consentKey, consentKey))
      .limit(1);
    const same =
      first &&
      (Object.keys(wantedRow) as (keyof typeof wantedRow)[]).every((key) => first[key] === wantedRow[key]);
    if (!same || first.consumedAt || first.expiresAt < new Date()) {
      return stale(request, "This consent form was already used");
    }
  }

  return forwardResponse(codeCallback(authorization.redirect, code, authorization.state), host);
}
