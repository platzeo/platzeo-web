/**
 * Logging in for API tests: through the real next-auth credentials flow for
 * staff accounts, plus the two token-based ways into the API.
 */
import { TEST_ORIGIN } from "./env";
import { CookieJar, request, type RequestOptions, type TestResponse } from "./http";
import { freshCode } from "./two-factor";

export interface SessionUser {
  id: string;
  email: string;
  role: string;
  firstName: string;
  lastName: string;
  restaurantId: string | null;
}

/** The session the server sees for this jar, or null when logged out. */
export async function sessionOf(jar: CookieJar): Promise<SessionUser | null> {
  const res = await request("/api/auth/session", { jar });
  if (res.status !== 200) return null;
  const session = res.json<{ user?: SessionUser } | null>();
  return session?.user ?? null;
}

export interface LoginResult {
  ok: boolean;
  jar: CookieJar;
  /** Status and redirect target of the credentials callback. */
  status: number;
  location: string | null;
  user: SessionUser | null;
}

/**
 * Run the credentials flow the login page uses (CSRF token, then POST to the
 * callback) and report what happened. Does not throw on wrong credentials.
 * An account with a two-factor login gets its code entered too; for the
 * first step alone use `tryProviderLogin("credentials", …)`.
 */
export async function tryLogin(email: string, password: string): Promise<LoginResult> {
  const first = await tryProviderLogin("credentials", { email, password });
  if (signInCode(first) !== "second_step") return first;
  return tryProviderLogin("two-factor", { code: await freshCode(email) }, undefined, first.jar);
}

/** The code of a refused sign-in ("second_step", "rate_limited_3"), or null. */
export function signInCode(result: Pick<LoginResult, "location">): string | null {
  return result.location ? new URL(result.location, TEST_ORIGIN).searchParams.get("code") : null;
}

/**
 * The same flow for another sign-in provider of lib/auth.ts: "ticket"
 * (`{ ticket }`), "email-code" (`{ email, code }`) or "two-factor"
 * (`{ code }`, with the jar of the first step).
 */
export async function tryProviderLogin(
  provider: "credentials" | "ticket" | "email-code" | "two-factor",
  fields: Record<string, string>,
  ip?: string,
  jar: CookieJar = new CookieJar(),
): Promise<LoginResult> {
  const csrf = await request("/api/auth/csrf", { jar });
  const { csrfToken } = csrf.json<{ csrfToken: string }>();
  const res = await request(`/api/auth/callback/${provider}`, {
    jar,
    form: { csrfToken, ...fields, callbackUrl: `${TEST_ORIGIN}/admin/dashboard` },
    headers: { origin: TEST_ORIGIN },
    ip,
  });
  const user = await sessionOf(jar);
  return { ok: user !== null, jar, status: res.status, location: res.location, user };
}

const jars = new Map<string, CookieJar>();

/**
 * Log in and return the cookie jar; throws when the login fails. Jars are
 * cached per account within a test file, because the server allows only ten
 * login attempts per address and minute.
 *
 *   const jar = await login(owner.email, owner.password);
 *   const res = await request("/api/admin/dashboard", { jar });
 */
export async function login(email: string, password: string): Promise<CookieJar> {
  const key = `${email}\n${password}`;
  const cached = jars.get(key);
  if (cached) return cached;
  const result = await tryLogin(email, password);
  if (!result.ok) {
    throw new Error(
      `Login as ${email} failed (callback answered ${result.status}, redirect to ${result.location}).`,
    );
  }
  jars.set(key, result.jar);
  return result.jar;
}

/** Forget cached logins, e.g. after changing a password or a role. */
export function forgetLogins(): void {
  jars.clear();
}

/** Request as a staff app session (`plz_staff_…` token, see fixtures). */
export function staffRequest(
  token: string,
  path: string,
  options: RequestOptions = {},
): Promise<TestResponse> {
  return request(path, { ...options, bearer: token });
}

/** Request with a public API key (`plz_live_…`, see fixtures). */
export function apiKeyRequest(
  key: string,
  path: string,
  options: RequestOptions = {},
): Promise<TestResponse> {
  return request(path, { ...options, apiKey: key });
}
