import { claimsFor, loadPerson, readAccessToken } from "@/lib/sso/oidc";

const NO_STORE = { "Cache-Control": "no-store" };

function unauthorized(description: string): Response {
  return Response.json(
    { error: "invalid_token", error_description: description },
    {
      status: 401,
      headers: { ...NO_STORE, "WWW-Authenticate": `Bearer error="invalid_token", error_description="${description}"` },
    },
  );
}

/** GET or POST /api/sso/userinfo: the claims for the access token's scopes. */
async function userinfo(request: Request): Promise<Response> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const access = token ? readAccessToken(token) : null;
  if (!access) return unauthorized("Missing, invalid or expired access token");
  const person = await loadPerson(access.sub);
  if (!person || !person.emailVerified) return unauthorized("The account cannot sign in");
  return Response.json(claimsFor(person, access.scope), { headers: NO_STORE });
}

export const GET = userinfo;
export const POST = userinfo;
