import { signingKey } from "@/lib/sso/oidc";

/** GET /api/sso/jwks: the public key the ID tokens are signed with. */
export function GET() {
  const key = signingKey();
  if (!key) return Response.json({ error: "sso_not_configured" }, { status: 503 });
  return Response.json({ keys: [key.jwk] }, { headers: { "Cache-Control": "public, max-age=300" } });
}
