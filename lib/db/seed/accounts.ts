import { createHash } from "crypto";
import { getTableColumns } from "drizzle-orm";
import { hashToken } from "../../security";
import * as schema from "../schema";
import type { Ctx } from "./context";
import type { Venue } from "./floor";
import { guestEmail } from "./bookings";
import { APP_URL, GUEST_PASSWORD, restaurantId, userId } from "./world";
import { fixedHex, fixedToken, uid } from "./util";

/**
 * Everything that authenticates: guest accounts for /my, API keys, OAuth
 * clients and tokens, staff-app devices and sessions. Each credential is
 * stored the way the app stores it (SHA-256 or bcrypt) and its plaintext is
 * written to LOGINS.md.
 */

export function guestAccountId(personKey: string): string {
  return uid("guest-account", personKey);
}

interface AccountDef {
  key: string;
  firstName: string;
  lastName: string;
  phone?: string;
  password: boolean;
  verified: boolean;
  locale?: string;
  /** Venues whose guest row (same e-mail) is linked to the account. */
  linkGuestsIn: string[];
  note: string;
}

export const GUEST_ACCOUNTS: AccountDef[] = [
  {
    key: "anna.schmidt",
    firstName: "Anna",
    lastName: "Schmidt",
    phone: "+49 151 20000001",
    password: true,
    verified: true,
    linkGuestsIn: ["alte-muehle", "hafenkueche"],
    note: "Main guest account: stamp card at alte-muehle, points card at hafenkueche, event signup, upcoming reservations. Her guest row at weinstube-rebstock is deliberately not linked.",
  },
  {
    key: "max.mustermann",
    firstName: "Max",
    lastName: "Mustermann",
    phone: "+49 151 20000002",
    password: true,
    verified: true,
    linkGuestsIn: ["alte-muehle"],
    note: "One stamp card at alte-muehle that is full (reward ready).",
  },
  {
    key: "sophie.mueller",
    firstName: "Sophie",
    lastName: "Müller",
    password: false,
    verified: true,
    linkGuestsIn: ["alte-muehle", "hafenkueche"],
    note: "Magic-link only, no password. Password login must fail; use the magic link.",
  },
  {
    key: "thomas.schaefer",
    firstName: "Thomas",
    lastName: "Schäfer",
    password: true,
    verified: false,
    linkGuestsIn: ["alte-muehle", "hafenkueche"],
    note: "Password set but e-mail never verified. A verify link is seeded.",
  },
  {
    key: "zoe.oconnor",
    firstName: "Zoë",
    lastName: "O'Connor",
    password: true,
    verified: true,
    locale: "en",
    linkGuestsIn: ["green-fork", "hafenkueche"],
    note: "English locale. Guest at green-fork (no cards there) and a blocked points card at hafenkueche.",
  },
  {
    key: "neu.hier",
    firstName: "Nele",
    lastName: "Neuhier",
    password: true,
    verified: true,
    linkGuestsIn: [],
    note: "Fresh account without guests, cards or signups: empty state of /my.",
  },
];

export function seedGuestAccounts(ctx: Ctx, venues: Map<string, Venue>) {
  const { clock, rows, manifest } = ctx;

  GUEST_ACCOUNTS.forEach((a, i) => {
    const id = guestAccountId(a.key);
    const createdAt = clock.at(-(200 - i * 20), "18:00");
    rows.guestAccounts.push({
      id,
      email: guestEmail(a.key),
      firstName: a.firstName,
      lastName: a.lastName,
      phone: a.phone ?? "",
      passwordHash: a.password ? ctx.guestPasswordHash : null,
      emailVerifiedAt: a.verified ? new Date(createdAt.getTime() + 10 * 60_000) : null,
      locale: a.locale ?? "de",
      lastLoginAt: a.verified ? clock.at(-(i + 1), "21:00") : null,
      createdAt,
      updatedAt: createdAt,
    });
    for (const venueKey of a.linkGuestsIn) {
      const guest = venues.get(venueKey)?.guestByKey.get(a.key);
      if (!guest) throw new Error(`guest account ${a.key}: no guest row in ${venueKey}`);
      const row = rows.guests.find((g) => g.id === guest.id);
      if (row) row.accountId = id;
    }
    manifest.guestAccounts.push({
      id,
      email: guestEmail(a.key),
      password: a.password ? GUEST_PASSWORD : null,
      name: `${a.firstName} ${a.lastName}`,
      verified: a.verified,
      note: a.note,
    });
  });

  // Sessions: lib/guest-auth.ts stores SHA-256 of a 48-byte base64url token.
  const sessions: { label: string; account: string; expiresAt: Date; revokedAt?: Date; note: string }[] = [
    {
      label: "anna-active",
      account: "anna.schmidt",
      expiresAt: clock.inMinutes(30 * 24 * 60),
      note: "Valid session for anna.schmidt@example.com. Send as cookie platzeo_guest_session=<value> to skip the login.",
    },
    {
      label: "anna-revoked",
      account: "anna.schmidt",
      expiresAt: clock.inMinutes(20 * 24 * 60),
      revokedAt: clock.minutesAgo(3 * 24 * 60),
      note: "Revoked session (logged out). Must be rejected.",
    },
    {
      label: "max-expired",
      account: "max.mustermann",
      expiresAt: clock.minutesAgo(2 * 24 * 60),
      note: "Expired session. Must be rejected.",
    },
  ];
  for (const sess of sessions) {
    const plain = fixedToken(`guest-session:${sess.label}`, 48);
    rows.guestSessions.push({
      id: uid("guest-session", sess.label),
      accountId: guestAccountId(sess.account),
      token: hashToken(plain),
      expiresAt: sess.expiresAt,
      userAgent: "Mozilla/5.0 (seed) platzeo-local-test",
      revokedAt: sess.revokedAt ?? null,
      createdAt: new Date(sess.expiresAt.getTime() - 30 * 24 * 60 * 60_000),
    });
    manifest.secrets.push({ group: "Guest sessions (/my)", label: sess.label, value: plain, note: sess.note });
  }

  // One-shot links. The app issues them for 15 minutes; the usable ones here
  // live for a week so they survive until someone tests them.
  const authTokens: {
    label: string;
    account: string;
    purpose: "magic" | "verify" | "reset";
    expiresAt: Date;
    usedAt?: Date;
    note: string;
  }[] = [
    {
      label: "magic-sophie",
      account: "sophie.mueller",
      purpose: "magic",
      expiresAt: clock.inMinutes(7 * 24 * 60),
      note: "Valid magic login link for sophie.mueller@example.com (7 days from seeding; the app issues 15 min). Single use.",
    },
    {
      label: "verify-thomas",
      account: "thomas.schaefer",
      purpose: "verify",
      expiresAt: clock.inMinutes(7 * 24 * 60),
      note: "Valid e-mail verification link for thomas.schaefer@example.com. Sets email_verified_at and logs in.",
    },
    {
      label: "reset-max",
      account: "max.mustermann",
      purpose: "reset",
      expiresAt: clock.inMinutes(7 * 24 * 60),
      note: "Token with purpose reset for max.mustermann@example.com. Only accepted with ?purpose=reset appended to the link; it then logs in like a magic link.",
    },
    {
      label: "magic-anna-expired",
      account: "anna.schmidt",
      purpose: "magic",
      expiresAt: clock.minutesAgo(60),
      note: "Expired magic link. Must be rejected.",
    },
    {
      label: "magic-anna-used",
      account: "anna.schmidt",
      purpose: "magic",
      expiresAt: clock.inMinutes(10),
      usedAt: clock.minutesAgo(4),
      note: "Magic link that was already used. Must be rejected.",
    },
  ];
  for (const t of authTokens) {
    const plain = fixedToken(`guest-auth:${t.label}`, 32);
    rows.guestAuthTokens.push({
      id: uid("guest-auth", t.label),
      accountId: guestAccountId(t.account),
      token: hashToken(plain),
      purpose: t.purpose,
      expiresAt: t.expiresAt,
      usedAt: t.usedAt ?? null,
      createdAt: clock.minutesAgo(5),
    });
    manifest.secrets.push({
      group: "Guest one-shot links (/my)",
      label: t.label,
      value: `${APP_URL}/my/magic/${plain}${t.purpose === "magic" ? "" : `?purpose=${t.purpose}`}`,
      note: t.note,
    });
  }
}

// ─── API keys ───────────────────────────────────────────────────────

export function seedApiKeys(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;
  const keys: { label: string; restaurant: string; user: string; name: string; revoked?: boolean; usedDaysAgo?: number; note: string }[] = [
    { label: "alte-muehle-wordpress", restaurant: "alte-muehle", user: "kathrin", name: "WordPress-Plugin", usedDaysAgo: 0, note: "Active key for alte-muehle." },
    { label: "alte-muehle-revoked", restaurant: "alte-muehle", user: "kathrin", name: "Altes Kassensystem", revoked: true, usedDaysAgo: 90, note: "Revoked key. Must answer 401." },
    { label: "hafenkueche-kasse", restaurant: "hafenkueche", user: "hafenOwner", name: "Kassenanbindung", usedDaysAgo: 1, note: "Active key for hafenkueche." },
    { label: "green-fork-website", restaurant: "green-fork", user: "forkOwner", name: "Website widget", note: "Active key in the unrelated organisation (cross-tenant tests). Never used so far." },
    { label: "cafe-morgenrot-website", restaurant: "cafe-morgenrot", user: "cafeOwner", name: "Website", usedDaysAgo: 2, note: "Active key of the starter tenant that is at its quota." },
    { label: "grillhaus-suspended", restaurant: "grillhaus-feuerstelle", user: "grillOwner", name: "Lieferdienst", usedDaysAgo: 45, note: "Key of the suspended tenant. Not revoked; whether it may still work is a product question." },
    { label: "vesuvio-expired-trial", restaurant: "pizzeria-vesuvio", user: "vesuvioOwner", name: "Testintegration", usedDaysAgo: 5, note: "Key of the tenant whose trial expired." },
  ];
  for (const k of keys) {
    // Same shape as POST /api/admin/api-keys: "plz_live_" + generateSecureToken(24).
    const plain = `plz_live_${fixedToken(`api-key:${k.label}`, 24)}`;
    const createdAt = clock.at(-(k.revoked ? 300 : 100), "14:00");
    rows.apiKeys.push({
      id: uid("api-key", k.label),
      userId: userId(k.user),
      restaurantId: restaurantId(k.restaurant),
      key: hashToken(plain),
      name: k.name,
      lastUsedAt: k.usedDaysAgo === undefined ? null : clock.at(-k.usedDaysAgo, "09:00"),
      createdAt,
      revokedAt: k.revoked ? clock.at(-60, "10:00") : null,
    });
    manifest.secrets.push({
      group: "API keys (header X-API-Key)",
      label: `${k.restaurant} · ${k.name}`,
      value: plain,
      note: k.note,
    });
  }
}

// ─── OAuth ──────────────────────────────────────────────────────────

export const OAUTH_TEST_CLIENT_ID = "local-test-client";
export const OAUTH_TEST_REDIRECT = "http://127.0.0.1:3999/oauth/callback";
export const OAUTH_WP_LOCAL_REDIRECT = "http://localhost:8088/wp-admin/admin-post.php?action=platzeo_oauth_callback";

/** What the WordPress plugin asks for (class-platzeo-auth.php). */
const OAUTH_SCOPE = "reservations restaurants";

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function seedOAuth(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;
  const createdAt = clock.at(-300, "10:00");

  rows.oauthClients.push(
    {
      id: uid("oauth-client", "wordpress-plugin"),
      clientId: "wordpress-plugin",
      name: "platzeo WordPress Plugin",
      // lib/oauth-clients.ts registers ["*"], which /api/oauth/authorize no
      // longer honours. The second entry is the local WordPress container so
      // the flow can be exercised at all (see findings).
      redirectUris: ["*", OAUTH_WP_LOCAL_REDIRECT],
      createdAt,
    },
    {
      id: uid("oauth-client", "staff-app"),
      clientId: "staff-app",
      name: "platzeo Staff App",
      redirectUris: [],
      createdAt,
    },
    {
      id: uid("oauth-client", OAUTH_TEST_CLIENT_ID),
      clientId: OAUTH_TEST_CLIENT_ID,
      name: "Lokaler Test-Client",
      redirectUris: [OAUTH_TEST_REDIRECT],
      createdAt,
    },
  );
  manifest.secrets.push(
    {
      group: "OAuth",
      label: "client wordpress-plugin",
      value: "wordpress-plugin",
      note: `Public client, PKCE S256, no client secret (the schema has no column for one). Redirect URIs: "*" and ${OAUTH_WP_LOCAL_REDIRECT}`,
    },
    {
      group: "OAuth",
      label: `client ${OAUTH_TEST_CLIENT_ID}`,
      value: OAUTH_TEST_CLIENT_ID,
      note: `Public client, PKCE S256, no client secret. Redirect URI: ${OAUTH_TEST_REDIRECT}`,
    },
    {
      group: "OAuth",
      label: "client staff-app",
      value: "staff-app",
      note: "Internal client that staff-app sessions are stored under. No redirect URIs; not usable with /api/oauth/authorize.",
    },
  );

  // Authorization codes: SHA-256(code) plus the PKCE challenge.
  const codes: { label: string; user: string; expiresAt: Date; consumedAt?: Date; note: string }[] = [
    {
      label: "code-valid",
      user: "kathrin",
      expiresAt: clock.inMinutes(7 * 24 * 60),
      note: "Unused authorization code for kathrin.berger (valid 7 days from seeding). Exchange once at POST /api/oauth/token.",
    },
    { label: "code-expired", user: "kathrin", expiresAt: clock.minutesAgo(30), note: "Expired code. Must answer invalid_grant." },
    {
      label: "code-consumed",
      user: "forkOwner",
      expiresAt: clock.inMinutes(60),
      consumedAt: clock.minutesAgo(2),
      note: "Code that is marked consumed. Must answer invalid_grant.",
    },
  ];
  for (const c of codes) {
    const code = fixedToken(`oauth-code:${c.label}`, 32);
    const verifier = fixedToken(`oauth-verifier:${c.label}`, 48);
    rows.oauthAuthorizationCodes.push({
      id: uid("oauth-code", c.label),
      codeHash: hashToken(code),
      clientId: OAUTH_TEST_CLIENT_ID,
      userId: userId(c.user),
      codeChallenge: pkceChallenge(verifier),
      redirectUri: OAUTH_TEST_REDIRECT,
      scope: OAUTH_SCOPE,
      expiresAt: c.expiresAt,
      consumedAt: c.consumedAt ?? null,
      createdAt: clock.minutesAgo(3),
    });
    manifest.secrets.push({
      group: "OAuth",
      label: c.label,
      value: `code=${code} code_verifier=${verifier}`,
      note: `${c.note} client_id=${OAUTH_TEST_CLIENT_ID}, redirect_uri=${OAUTH_TEST_REDIRECT}`,
    });
  }

  // Access / refresh tokens as /api/oauth/token would have issued them.
  const tokens: {
    label: string;
    client: string;
    user: string;
    expiresAt: Date;
    revokedAt?: Date;
    refresh: boolean;
    note: string;
  }[] = [
    {
      label: "wp-kathrin",
      client: "wordpress-plugin",
      user: "kathrin",
      expiresAt: clock.inMinutes(7 * 24 * 60),
      refresh: true,
      note: "Valid Bearer token for kathrin.berger (resolves to her first restaurant, alte-muehle). Valid 7 days from seeding; the app issues 1 h.",
    },
    {
      label: "wp-fork-expired",
      client: "wordpress-plugin",
      user: "forkOwner",
      expiresAt: clock.minutesAgo(90),
      refresh: true,
      note: "Expired access token for owner@green-fork.test; its refresh token is still valid.",
    },
    {
      label: "wp-hafen-revoked",
      client: "wordpress-plugin",
      user: "hafenOwner",
      expiresAt: clock.inMinutes(24 * 60),
      revokedAt: clock.minutesAgo(600),
      refresh: true,
      note: "Revoked token pair for svenja.petersen. Access and refresh must both be rejected.",
    },
  ];
  for (const t of tokens) {
    const access = `plz_at_${fixedToken(`oauth-access:${t.label}`, 32)}`;
    const refresh = `plz_rt_${fixedToken(`oauth-refresh:${t.label}`, 32)}`;
    rows.oauthTokens.push({
      id: uid("oauth-token", t.label),
      clientId: t.client,
      userId: userId(t.user),
      accessToken: hashToken(access),
      refreshToken: t.refresh ? hashToken(refresh) : null,
      scope: OAUTH_SCOPE,
      expiresAt: t.expiresAt,
      revokedAt: t.revokedAt ?? null,
      createdAt: clock.minutesAgo(30),
    });
    manifest.secrets.push({
      group: "OAuth",
      label: `token ${t.label}`,
      value: `access_token=${access} refresh_token=${refresh}`,
      note: t.note,
    });
  }
}

// ─── Staff app: devices, sessions, login tokens ─────────────────────

export function staffDeviceId(label: string): string {
  return uid("staff-device", label);
}

export const STAFF_DEVICES: {
  label: string;
  restaurant: string;
  user: string;
  name: string;
  model: string;
  locked?: boolean;
  note: string;
}[] = [
  { label: "muehle-tablet", restaurant: "alte-muehle", user: "muehleHost", name: "Tablet Empfang", model: "Pixel Tablet", note: "Host device at alte-muehle." },
  { label: "muehle-phone", restaurant: "alte-muehle", user: "kathrin", name: "Handy Kathrin", model: "Pixel 7", note: "Owner device at alte-muehle." },
  { label: "muehle-locked", restaurant: "alte-muehle", user: "muehleManager", name: "Altes Tablet (gesperrt)", model: "Galaxy Tab A8", locked: true, note: "Locked device. Its session token must be rejected and it cannot be re-paired until unlocked." },
  { label: "hafen-tablet", restaurant: "hafenkueche", user: "hafenHost", name: "Tresen-Tablet", model: "Pixel Tablet", note: "Host device at hafenkueche." },
  { label: "fork-tablet", restaurant: "green-fork", user: "forkHost", name: "Host stand tablet", model: "Lenovo Tab M10", note: "Host device in the unrelated organisation (cross-tenant tests)." },
];

export function seedStaffApp(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;

  for (const d of STAFF_DEVICES) {
    const id = staffDeviceId(d.label);
    const firstSeenAt = clock.at(-80, "16:00");
    rows.staffDevices.push({
      id,
      userId: userId(d.user),
      restaurantId: restaurantId(d.restaurant),
      fingerprint: `seed-${fixedHex(`staff-fingerprint:${d.label}`, 16)}`,
      name: d.name,
      platform: "android",
      appVersion: "1.0.0",
      model: d.model,
      lockedAt: d.locked ? clock.at(-10, "11:00") : null,
      lockedBy: d.locked ? userId("kathrin") : null,
      lockedReason: d.locked ? "Gerät wurde im Gastraum liegen gelassen und nicht wiedergefunden." : null,
      firstSeenAt,
      lastSeenAt: d.locked ? clock.at(-11, "22:10") : clock.minutesAgo(35),
      createdAt: firstSeenAt,
    });
    manifest.ids.push({ group: "Staff devices", label: `${d.restaurant} · ${d.name}`, id, note: d.note });

    // Long-lived session as POST /api/admin/staff-app/exchange creates it.
    const session = `plz_staff_${fixedToken(`staff-session:${d.label}`, 32)}`;
    rows.oauthTokens.push({
      id: uid("oauth-token", "staff", d.label),
      clientId: "staff-app",
      userId: userId(d.user),
      accessToken: hashToken(session),
      scope: "staff",
      deviceId: id,
      expiresAt: clock.inMinutes(365 * 24 * 60),
      lastSeenAt: d.locked ? clock.at(-11, "22:10") : clock.minutesAgo(35),
      createdAt: firstSeenAt,
    });
    manifest.secrets.push({
      group: "Staff-app sessions (Authorization: Bearer …)",
      label: `${d.restaurant} · ${d.name}`,
      value: session,
      note: d.note,
    });
  }

  // Login tokens (QR / deep link). The app gives them five minutes, so the
  // seeded "valid" one lasts a day; mint fresh ones with
  // `node scripts/local.mjs staff-link <slug>`.
  const loginTokens: { label: string; restaurant: string; user: string; device?: string; expiresAt: Date; usedAt?: Date; note: string }[] = [
    {
      label: "valid-new-device",
      restaurant: "alte-muehle",
      user: "muehleHost",
      expiresAt: clock.inMinutes(24 * 60),
      note: "Unused login token that onboards a new device for service@alte-muehle.test (valid 24 h from seeding, single use).",
    },
    {
      label: "used",
      restaurant: "alte-muehle",
      user: "muehleHost",
      device: "muehle-tablet",
      expiresAt: clock.at(-80, "16:05"),
      usedAt: clock.at(-80, "16:01"),
      note: "Already used. Must answer 401.",
    },
    {
      label: "expired",
      restaurant: "hafenkueche",
      user: "hafenHost",
      expiresAt: clock.minutesAgo(55),
      note: "Expired without being used. Must answer 401.",
    },
  ];
  for (const t of loginTokens) {
    const plain = fixedHex(`staff-login:${t.label}`, 32);
    rows.staffLoginTokens.push({
      id: uid("staff-login", t.label),
      token: hashToken(plain),
      userId: userId(t.user),
      restaurantId: restaurantId(t.restaurant),
      createdBy: userId(t.restaurant === "hafenkueche" ? "hafenOwner" : "kathrin"),
      deviceId: t.device ? staffDeviceId(t.device) : null,
      expiresAt: t.expiresAt,
      usedAt: t.usedAt ?? null,
      createdAt: new Date(t.expiresAt.getTime() - 5 * 60_000),
    });
    manifest.secrets.push({
      group: "Staff-app login tokens (deep link)",
      label: t.label,
      value: `platzeo-staff://login?token=${plain}`,
      note: t.note,
    });
  }
}

/**
 * Columns that newer migrations add to credentials, filled the way those
 * migrations fill existing rows, and only when schema.ts has the column:
 *   - api_keys.scopes: the two read permissions every existing key keeps;
 *   - oauth_tokens.restaurant_id / oauth_authorization_codes.restaurant_id:
 *     the user's oldest membership, which is what the old code resolved to.
 * Without this a freshly seeded key or grant would carry no access at all
 * once the code checks scopes. Staff-app sessions are bound through their
 * device and are left alone.
 */
export function applyCredentialDefaults(ctx: Ctx) {
  const { rows } = ctx;
  const firstRestaurant = (user: string | null | undefined): string | null => {
    const memberships = rows.userRestaurants
      .filter((m) => m.userId === user)
      .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
    return memberships[0]?.restaurantId ?? null;
  };

  if ("scopes" in getTableColumns(schema.apiKeys)) {
    for (const key of rows.apiKeys as Record<string, unknown>[]) {
      if (!key.revokedAt) key.scopes = ["api.restaurants.read", "api.availability.read"];
    }
  }
  if ("restaurantId" in getTableColumns(schema.oauthTokens)) {
    for (const token of rows.oauthTokens as Record<string, unknown>[]) {
      if (token.clientId !== "staff-app") token.restaurantId = firstRestaurant(token.userId as string);
    }
  }
  if ("restaurantId" in getTableColumns(schema.oauthAuthorizationCodes)) {
    for (const code of rows.oauthAuthorizationCodes as Record<string, unknown>[]) {
      code.restaurantId = firstRestaurant(code.userId as string);
    }
  }
}
