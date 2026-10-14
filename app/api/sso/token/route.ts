import {
  SSO_ACCESS_TTL_S,
  issueAccessToken,
  issueIdToken,
  loadPerson,
  pkceChallenge,
  readCode,
  signingKey,
  ssoClient,
} from "@/lib/sso/oidc";
import { syncZammadCustomer } from "@/lib/sso/zammad";
import { safeEqual } from "@/lib/security";

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

function tokenError(error: string, description: string, status = 400): Response {
  return Response.json({ error, error_description: description }, { status, headers: NO_STORE });
}

/** client_id from the body or from HTTP Basic (the secret, if any, is ignored: no client has one). */
function clientIdOf(request: Request, params: Record<string, string>): string | null {
  const auth = request.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("basic ")) {
    try {
      const decoded = Buffer.from(auth.slice(6).trim(), "base64").toString("utf8");
      const id = decodeURIComponent(decoded.split(":")[0] ?? "");
      if (id) return id;
    } catch {
      // fall through to the body
    }
  }
  return params.client_id || null;
}

/**
 * POST /api/sso/token
 * The tool exchanges the code for an ID token (who the person is) and a
 * short access token for /api/sso/userinfo. PKCE proves it is the same
 * session that started the sign-in.
 */
export async function POST(request: Request) {
  let params: Record<string, string>;
  try {
    const form = await request.formData();
    params = Object.fromEntries(
      [...form.entries()].filter((e): e is [string, string] => typeof e[1] === "string"),
    );
  } catch {
    return tokenError("invalid_request", "Body must be form-encoded");
  }

  const key = signingKey();
  if (!key) return tokenError("server_error", "SSO is not configured", 503);
  if (params.grant_type !== "authorization_code") {
    return tokenError("unsupported_grant_type", "Only authorization_code is supported");
  }
  const client = ssoClient(clientIdOf(request, params));
  if (!client) return tokenError("invalid_client", "Unknown client", 401);

  const code = params.code ? readCode(params.code) : null;
  if (!code) return tokenError("invalid_grant", "Invalid or expired code");
  if (code.client !== client.clientId) return tokenError("invalid_grant", "Code was issued to another client");
  if (params.redirect_uri !== code.redirect) return tokenError("invalid_grant", "redirect_uri mismatch");
  const verifier = params.code_verifier ?? "";
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !safeEqual(pkceChallenge(verifier), code.challenge)) {
    return tokenError("invalid_grant", "PKCE verification failed");
  }

  // The account as it is now: deleted or unconfirmed since the code was made
  // means no sign-in.
  const person = await loadPerson(code.sub);
  if (!person || !person.emailVerified) return tokenError("invalid_grant", "The account cannot sign in");

  if (client.clientId === "zammad") {
    const outcome = await syncZammadCustomer(person);
    if (outcome !== "linked" && outcome !== "not configured") console.info(`[sso] zammad sync: ${outcome}`);
  }

  const accessToken = issueAccessToken({ sub: person.id, client: client.clientId, scope: code.scope });
  return Response.json(
    {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: SSO_ACCESS_TTL_S,
      scope: code.scope,
      id_token: issueIdToken(person, code, accessToken, key),
    },
    { headers: NO_STORE },
  );
}
