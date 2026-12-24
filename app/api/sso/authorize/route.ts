import { type NextRequest } from "next/server";
import { signedInPerson } from "@/lib/oauth/connect";
import { htmlResponse, noticePage } from "@/lib/oauth/pages";
import { signInPath } from "@/lib/permissions/identity";
import { isValidCodeChallenge } from "@/lib/oauth-clients";
import { issueCode, loadPerson, signingKey, ssoClient, SSO_SCOPES } from "@/lib/sso/oidc";
import { appBaseUrl } from "@/lib/security";

const NO_STORE = { "Cache-Control": "no-store" };

function notice(title: string, paragraphs: string[], technical: string | null, status: number): Response {
  return htmlResponse(noticePage({ title, paragraphs, technical }), status);
}

function callback(redirectUri: string, params: Record<string, string>): Response {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: url.toString(), ...NO_STORE } });
}

/**
 * GET /api/sso/authorize
 * Signs a person into one of Platzeo's own tools. No consent page: the tools
 * are Platzeo's (lib/sso/oidc.ts). Someone who is not signed in goes to the
 * login and comes back here.
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const client = ssoClient(q.get("client_id"));
  const redirectUri = q.get("redirect_uri") ?? "";
  const state = q.get("state") ?? "";

  // Until client and redirect URI are known nothing goes to the redirect URI.
  if (!client || redirectUri !== client.redirectUri) {
    return notice(
      "Die Anmeldung kann nicht gestartet werden",
      ["Platzeo kennt diese Anwendung oder ihre Rücksprungadresse nicht."],
      !client ? "invalid_client: unknown client_id" : "invalid_request: redirect_uri does not match",
      400,
    );
  }
  const fail = (error: string, description: string) =>
    callback(redirectUri, { error, error_description: description, state });

  if (!signingKey()) return fail("server_error", "SSO is not configured");
  if (q.get("response_type") !== "code") return fail("unsupported_response_type", "Only response_type=code is supported");
  const scopes = (q.get("scope") ?? "").split(" ").filter(Boolean);
  if (!scopes.includes("openid")) return fail("invalid_scope", "The openid scope is required");
  const unknown = scopes.filter((s) => !(SSO_SCOPES as readonly string[]).includes(s));
  if (unknown.length > 0) return fail("invalid_scope", `Unknown scope: ${unknown.join(" ")}`);
  const challenge = q.get("code_challenge") ?? "";
  if (q.get("code_challenge_method") !== "S256" || !isValidCodeChallenge(challenge)) {
    return fail("invalid_request", "PKCE with code_challenge_method=S256 is required");
  }

  const signedIn = await signedInPerson();
  if (!signedIn) {
    const back = `/api/sso/authorize?${q.toString()}`;
    const login = new URL(await signInPath(back), appBaseUrl());
    return new Response(null, { status: 302, headers: { Location: login.toString(), ...NO_STORE } });
  }

  const person = await loadPerson(signedIn.id);
  if (!person) return fail("access_denied", "Unknown account");
  if (!person.emailVerified) {
    // The tool links accounts by address; an unconfirmed one is not passed on.
    return notice(
      "Bitte bestätigen Sie zuerst Ihre E-Mail-Adresse",
      [
        `Für die Anmeldung bei ${client.name} muss Ihre E-Mail-Adresse bestätigt sein.`,
        "Klicken Sie auf den Link in der E-Mail von Platzeo oder fordern Sie im Verwaltungsbereich eine neue an. Danach klappt die Anmeldung.",
      ],
      null,
      403,
    );
  }

  const code = issueCode({
    sub: person.id,
    client: client.clientId,
    redirect: redirectUri,
    challenge,
    nonce: q.get("nonce"),
    scope: scopes.join(" "),
  });
  return callback(redirectUri, { code, state });
}
