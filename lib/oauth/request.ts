/**
 * One reading of an authorization request, used by every step that sees it:
 * GET /api/oauth/authorize, the consent page and the form post. The hidden
 * fields of the consent form could have been changed on the way, so each
 * step checks everything again from here.
 *
 * Order, as RFC 6749 asks: the application and its redirect URI first. While
 * those are not established nothing is ever sent to the redirect URI, not
 * even an error. Everything after that is a problem of the request the
 * application made, and it is told with an OAuth error on its own callback.
 */
import {
  checkRedirectUri,
  getOAuthClient,
  isValidCodeChallenge,
  type OAuthClientLike,
  type RedirectCheck,
} from "@/lib/oauth-clients";
import { isMcpResource, mcpResource } from "@/lib/mcp/config";
import {
  MCP_DEFAULT_SCOPES,
  grantableScopes,
  isMcpOnlyScope,
  parseRequestedScopes,
  type OAuthScope,
} from "@/lib/permissions/oauth-scopes";
import { forwardPage, htmlResponse, noticePage } from "./pages";

type OkRedirect = Extract<RedirectCheck, { ok: true }>;

export type AuthorizationRequest = {
  client: OAuthClientLike;
  redirect: OkRedirect;
  redirectUri: string;
  codeChallenge: string;
  /** The scopes a grant will carry: the requested ones that have endpoints. */
  scopes: OAuthScope[];
  /**
   * The server the tokens are for (RFC 8707): the MCP server, or null for
   * the public API. A client that registered itself is always an MCP client.
   */
  resource: string | null;
  state: string;
};

export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_scope"
  | "invalid_target"
  | "unsupported_response_type"
  | "access_denied";

export type RequestProblem = {
  error: OAuthErrorCode;
  /** English, for the developer of the application. */
  description: string;
  /** German, for the person in front of the browser. */
  message: string;
  /** Set when the application may be told on its callback. */
  redirect: OkRedirect | null;
  state: string;
};

type Reader = (name: string) => string | null;

export async function readAuthorizationRequest(
  get: Reader,
  options: { fromApplication: boolean },
): Promise<{ ok: true; request: AuthorizationRequest } | { ok: false; problem: RequestProblem }> {
  const clientId = get("client_id") ?? "";
  const redirectUri = get("redirect_uri") ?? "";
  const codeChallenge = get("code_challenge") ?? "";
  const state = get("state") ?? "";

  const fail = (
    error: OAuthErrorCode,
    description: string,
    message: string,
    redirect: OkRedirect | null,
  ) => ({ ok: false as const, problem: { error, description, message, redirect, state } });

  if (!clientId || !redirectUri) {
    return fail(
      "invalid_request",
      "Missing required parameters: client_id, redirect_uri, code_challenge",
      "Der Anfrage fehlen Angaben zur Anwendung.",
      null,
    );
  }
  const client = await getOAuthClient(clientId);
  if (!client) {
    return fail("invalid_client", "Unknown client_id", "Platzeo kennt diese Anwendung nicht.", null);
  }
  const redirect = checkRedirectUri(client, redirectUri);
  if (!redirect.ok) {
    return fail(
      "invalid_request",
      "redirect_uri is not allowed for this client",
      "Die Adresse, an die diese Anwendung zurückleiten möchte, ist für sie nicht zugelassen.",
      null,
    );
  }

  // From here on the application can be told on its own callback.
  if (options.fromApplication) {
    if (get("response_type") !== "code") {
      return fail(
        "unsupported_response_type",
        "Only response_type=code is supported",
        "Die Anwendung verwendet ein Anmeldeverfahren, das Platzeo nicht unterstützt.",
        redirect,
      );
    }
    if (get("code_challenge_method") !== "S256") {
      return fail(
        "invalid_request",
        "Only code_challenge_method=S256 is supported",
        "Die Anfrage der Anwendung ist unvollständig.",
        redirect,
      );
    }
  }
  if (!codeChallenge) {
    return fail(
      "invalid_request",
      "Missing required parameters: client_id, redirect_uri, code_challenge",
      "Die Anfrage der Anwendung ist unvollständig.",
      redirect,
    );
  }
  if (!isValidCodeChallenge(codeChallenge)) {
    return fail(
      "invalid_request",
      "code_challenge must be the base64url SHA-256 of the verifier (43 characters)",
      "Die Anfrage der Anwendung ist unvollständig.",
      redirect,
    );
  }

  // The server the tokens are for. Only the MCP server can be named; the
  // public API is what a request without the parameter gets, as before.
  const resourceParam = get("resource");
  if (resourceParam && !isMcpResource(resourceParam)) {
    return fail(
      "invalid_target",
      "resource must be the Platzeo MCP server",
      "Die Anwendung fragt nach einem Zugriff, den es bei Platzeo nicht gibt.",
      redirect,
    );
  }
  const forMcp = !!resourceParam || client.dynamic;

  const requested = parseRequestedScopes(get("scope"));
  if (!requested.ok) {
    return fail(
      "invalid_scope",
      `Unknown scope: ${requested.unknown.join(", ")}`,
      "Die Anwendung fragt nach einem Zugriff, den es bei Platzeo nicht gibt.",
      redirect,
    );
  }
  if (forMcp) {
    // The MCP server knows its own scopes only. A client that names none
    // of them (or none at all) gets both, and the consent page shows them.
    const asked = requested.scopes.filter(isMcpOnlyScope);
    const scopes = asked.length > 0 ? asked : [...MCP_DEFAULT_SCOPES];
    return {
      ok: true,
      request: { client, redirect, redirectUri, codeChallenge, scopes, resource: mcpResource(), state },
    };
  }
  if (requested.scopes.some(isMcpOnlyScope)) {
    return fail(
      "invalid_scope",
      `Only a request for the MCP server (resource) may ask for ${requested.scopes.filter(isMcpOnlyScope).join(", ")}`,
      "Die Anwendung fragt nach einem Zugriff, den es bei Platzeo nicht gibt.",
      redirect,
    );
  }
  if (requested.scopes.length === 0) {
    return fail(
      "invalid_scope",
      "At least one scope is required",
      "Die Anwendung hat nicht angegeben, worauf sie zugreifen möchte.",
      redirect,
    );
  }
  const scopes = grantableScopes(requested.scopes);
  if (scopes.length === 0) {
    return fail(
      "invalid_scope",
      `No endpoint uses the scope ${requested.scopes.join(" ")} yet; ask for restaurants`,
      "Die Anwendung fragt nach einem Zugriff, den es bei Platzeo noch nicht gibt.",
      redirect,
    );
  }

  return { ok: true, request: { client, redirect, redirectUri, codeChallenge, scopes, resource: null, state } };
}

/** The application's callback with an OAuth error, from a validated redirect URI. */
export function errorCallback(
  redirect: OkRedirect,
  error: OAuthErrorCode,
  description: string,
  state: string,
): string {
  const url = new URL(redirect.url);
  url.searchParams.set("error", error);
  url.searchParams.set("error_description", description);
  if (state) url.searchParams.set("state", state);
  return url.toString();
}

/** The application's callback with the code. */
export function codeCallback(redirect: OkRedirect, code: string, state: string): string {
  const url = new URL(redirect.url);
  url.searchParams.set("code", code);
  if (state) url.searchParams.set("state", state);
  return url.toString();
}

/** True when a browser is asking (a navigation or a form post), not a script. */
export function wantsHtml(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The answer to a request that cannot be granted as it is: a German page for
 * a person, with the way back to the application where there is one, or the
 * OAuth error as JSON for a script.
 */
export function problemResponse(request: Request, problem: RequestProblem, status = 400): Response {
  if (!wantsHtml(request)) {
    return Response.json(
      { error: problem.error, error_description: problem.description },
      { status, headers: NO_STORE },
    );
  }
  return htmlResponse(
    noticePage({
      title: "Die Verbindung kann nicht hergestellt werden",
      paragraphs: [
        problem.message,
        problem.redirect
          ? "Das liegt an der Anwendung, nicht an Ihnen. Gehen Sie zurück und starten Sie die Verbindung dort erneut. Bleibt der Fehler, wenden Sie sich bitte an den Anbieter der Anwendung."
          : "Schließen Sie dieses Fenster und starten Sie die Verbindung auf Ihrer Website erneut. Bleibt der Fehler, wenden Sie sich bitte an den Anbieter der Anwendung.",
      ],
      back: problem.redirect
        ? {
            href: errorCallback(problem.redirect, problem.error, problem.description, problem.state),
            host: problem.redirect.displayHost,
          }
        : null,
      technical: `${problem.error}: ${problem.description}`,
    }),
    status,
  );
}

/** Sends the browser on to the application (see `forwardPage`). */
export function forwardResponse(href: string, host: string): Response {
  return htmlResponse(forwardPage({ href, host }));
}
