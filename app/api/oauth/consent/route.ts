import { type NextRequest } from "next/server";
import { oauthBaseUrl } from "@/lib/oauth-clients";
import { connectChoices, signedInPerson } from "@/lib/oauth/connect";
import { consentPage, htmlResponse } from "@/lib/oauth/pages";
import { refusalResponse } from "@/lib/oauth/refusal";
import { problemResponse, readAuthorizationRequest } from "@/lib/oauth/request";
import { signInPath } from "@/lib/permissions/identity";
import { OAUTH_SCOPES } from "@/lib/permissions/oauth-scopes";
import { appBaseUrl } from "@/lib/security";

/**
 * GET /api/oauth/consent
 * The page on which a person allows an application to reach a restaurant.
 *
 * It shows what is registered for the application and where the access
 * really goes; nothing of that is taken from the query string as given. The
 * person chooses the restaurant when they may connect more than one. Who may
 * not connect anything gets a page that says who can, with the way back to
 * the application (lib/oauth/refusal.ts).
 */
export async function GET(request: NextRequest) {
  const user = await signedInPerson();
  if (!user) {
    // Both URLs come from configuration, never from the Host or
    // X-Original-URI headers of the request.
    const currentUrl = new URL("/api/oauth/consent", oauthBaseUrl());
    currentUrl.search = request.nextUrl.search;
    const loginUrl = new URL(await signInPath(currentUrl.toString()), appBaseUrl());
    return Response.redirect(loginUrl.toString());
  }

  const searchParams = request.nextUrl.searchParams;
  const read = await readAuthorizationRequest((name) => searchParams.get(name), { fromApplication: false });
  if (!read.ok) return problemResponse(request, read.problem);
  const authorization = read.request;

  const choices = await connectChoices(user);
  if (choices.allowed.length === 0) {
    return refusalResponse(request, authorization, user, choices);
  }

  return htmlResponse(
    consentPage({
      clientName: authorization.client.name,
      nameIsClaimed: authorization.client.dynamic,
      assistant: authorization.resource !== null,
      siteHost: authorization.redirect.displayHost,
      anySite: authorization.redirect.anySite,
      person: { name: `${user.firstName} ${user.lastName}`.trim() || user.email, email: user.email },
      scopes: authorization.scopes.map((name) => ({
        label: OAUTH_SCOPES[name].label,
        description: OAUTH_SCOPES[name].description,
      })),
      restaurants: choices.allowed.map((r) => ({ id: r.id, name: r.name, city: null })),
      preselectedId: choices.activeId ?? choices.allowed[0].id,
      fields: {
        client_id: authorization.client.clientId,
        redirect_uri: authorization.redirectUri,
        code_challenge: authorization.codeChallenge,
        scope: authorization.scopes.join(" "),
        ...(authorization.resource ? { resource: authorization.resource } : {}),
        state: authorization.state,
        csrf: searchParams.get("csrf") ?? "",
      },
    }),
  );
}
