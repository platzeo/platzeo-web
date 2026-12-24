/**
 * Checks the seeded test world against a running app over HTTP:
 * every staff login through the real next-auth credentials flow, every
 * booking page with its tenant Host header, guest logins and one request
 * per seeded credential type (API key, OAuth token, staff session, links).
 *
 *   node scripts/local.mjs check-world [--base http://localhost:3000] [--out <file.json>] [--skip-sweep]
 *
 * Read-only: nothing here consumes a single-use token or changes data,
 * apart from last-login / last-used timestamps the app sets itself.
 * It needs no database access; credentials come from the seed definitions.
 */
import { existsSync, mkdirSync, writeFileSync } from "fs";
import http from "http";
import { dirname, join } from "path";
import postgres from "postgres";
import { userRoleEnum } from "../lib/db/schema";
import { buildWorld } from "../lib/db/seed/build";
import { emptyManifest, emptyRows, type Ctx, type Manifest } from "../lib/db/seed/context";
import { databaseUserRoles } from "../lib/db/seed/db-facts";
import { checkLocalDatabaseUrl } from "../lib/db/seed/guard";
import { createClock } from "../lib/db/seed/util";
import { TWO_FACTOR_SECRET } from "../lib/db/seed/world";
import { TOTP_PERIOD_S, fromBase32, totpCode, totpStep } from "../lib/two-factor/totp";

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

const args = process.argv.slice(2);
function option(name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const BASE = new URL(option("--base") ?? "http://localhost:3000");
const ROOT_HOST = BASE.host;

type RequestOptions = { host?: string; headers?: Record<string, string>; body?: string };

/** One retry: a dev server that is busy compiling can miss the first timeout. */
async function request(method: string, path: string, opts: RequestOptions = {}): Promise<Res> {
  try {
    return await requestOnce(method, path, opts);
  } catch {
    return requestOnce(method, path, opts);
  }
}

function requestOnce(method: string, path: string, opts: RequestOptions): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: BASE.hostname,
        port: BASE.port || 80,
        method,
        path,
        // Node cannot resolve <slug>.localhost, so tenants are addressed by header.
        headers: { host: opts.host ?? ROOT_HOST, ...opts.headers },
        timeout: 120_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout: ${method} ${path}`)));
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

class Jar {
  private cookies = new Map<string, string>();
  take(res: Res) {
    for (const line of res.headers["set-cookie"] ?? []) {
      const [pair] = line.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === "" || /max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header(): Record<string, string> {
    if (this.cookies.size === 0) return {};
    return { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") };
  }
  has(namePart: string): boolean {
    return [...this.cookies.keys()].some((k) => k.includes(namePart));
  }
}

function json<T = unknown>(res: Res): T | null {
  try {
    return JSON.parse(res.body) as T;
  } catch {
    return null;
  }
}

/** Which later-added roles have users: asked from the database when local.mjs passes its URL. */
async function availableRoles(): Promise<Set<string>> {
  const url = process.env.DATABASE_URL;
  if (!url || !checkLocalDatabaseUrl(url, "1").ok) return new Set<string>(userRoleEnum.enumValues);
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    return await databaseUserRoles(client);
  } finally {
    await client.end();
  }
}

function manifest(roles: Set<string>): Manifest {
  const ctx: Ctx = {
    clock: createClock(),
    rows: emptyRows(),
    manifest: emptyManifest(),
    availableRoles: roles,
    staffPasswordHash: "-",
    guestPasswordHash: "-",
    unusablePasswordHash: "-",
  };
  buildWorld(ctx);
  return ctx.manifest;
}

function row(cells: (string | number)[], widths: number[]): string {
  return cells.map((c, i) => String(c).padEnd(widths[i])).join("  ").trimEnd();
}

/** The real credentials flow: CSRF token, POST credentials, read the session. */
async function staffLogin(email: string, password: string) {
  const jar = new Jar();
  // A request without cookies can come back with two different csrf cookies
  // (one from the proxy, one from the route). Asking again with the cookie
  // set, as a browser would, gives a token that matches it.
  jar.take(await request("GET", "/api/auth/csrf"));
  const csrfRes = await request("GET", "/api/auth/csrf", { headers: jar.header() });
  jar.take(csrfRes);
  const csrfToken = json<{ csrfToken: string }>(csrfRes)?.csrfToken ?? "";

  const form = new URLSearchParams({ csrfToken, email, password, callbackUrl: `${BASE.origin}/admin/dashboard` }).toString();
  const loginRes = await request("POST", "/api/auth/callback/credentials", {
    headers: { ...jar.header(), "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(form)) },
    body: form,
  });
  jar.take(loginRes);

  // The platform admin has a second step. A code works once, so a run right
  // after another one waits for the next code.
  let step = String(loginRes.headers.location ?? "").includes("code=second_step") ? loginRes : null;
  for (let tries = 0; step && tries < 2; tries++) {
    if (tries > 0) {
      const next = (totpStep() + 1) * TOTP_PERIOD_S * 1000;
      await new Promise((resolve) => setTimeout(resolve, next - Date.now()));
    }
    const codeForm = new URLSearchParams({
      csrfToken,
      code: totpCode(fromBase32(TWO_FACTOR_SECRET), totpStep()),
      callbackUrl: `${BASE.origin}/admin/dashboard`,
    }).toString();
    step = await request("POST", "/api/auth/callback/two-factor", {
      headers: { ...jar.header(), "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(codeForm)) },
      body: codeForm,
    });
    jar.take(step);
    if (!String(step.headers.location ?? "").includes("second_step_used")) step = null;
  }

  const sessionRes = await request("GET", "/api/auth/session", { headers: jar.header() });
  const session = json<{ user?: { id: string; email: string; role: string; restaurantId: string | null } }>(sessionRes);
  return { jar, loginStatus: loginRes.status, location: String(loginRes.headers.location ?? ""), user: session?.user ?? null };
}

async function main() {
  const m = manifest(await availableRoles());
  const slugById = new Map(m.restaurants.map((r) => [r.id, r.slug]));
  const secret = (group: string, labelPart: string) =>
    m.secrets.find((s) => s.group.startsWith(group) && s.label.includes(labelPart))?.value ?? "";
  const report: Record<string, unknown[]> = {};
  let failures = 0;
  const expect = (ok: boolean) => {
    if (!ok) failures += 1;
    return ok ? "ok" : "UNEXPECTED";
  };

  const health = await request("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) {
    console.error(`No app answering at ${BASE.origin} (GET /api/health). Start it with: node scripts/local.mjs dev`);
    process.exit(1);
  }

  // ── Staff logins ────────────────────────────────────────────────
  console.log("\nStaff logins (next-auth credentials flow)");
  const w1 = [40, 17, 7, 24, 9, 9, 10];
  console.log(row(["e-mail", "role", "login", "session restaurant", "/admin", "/platform", "result"], w1));
  report.staffLogins = [];
  for (const u of m.users) {
    // Pending invites have no password: the shared one must be refused.
    const { jar, loginStatus, location, user } = await staffLogin(u.email, u.password ?? "platzeo-local-staff");
    const loggedIn = !!user;
    const sessionSlug = user?.restaurantId ? (slugById.get(user.restaurantId) ?? user.restaurantId) : "none";
    const adminRes = loggedIn ? await request("GET", "/api/admin/restaurant", { headers: jar.header() }) : null;
    const platformRes = loggedIn ? await request("GET", "/api/platform/restaurants", { headers: jar.header() }) : null;
    const platformList = platformRes ? json<unknown>(platformRes) : null;
    const platformCount = Array.isArray(platformList)
      ? platformList.length
      : Array.isArray((platformList as { restaurants?: unknown[] } | null)?.restaurants)
        ? (platformList as { restaurants: unknown[] }).restaurants.length
        : null;
    const shouldLogIn = u.password !== null;
    const result = expect(loggedIn === shouldLogIn && (!loggedIn || user!.role === u.role));
    console.log(
      row(
        [
          u.email,
          u.role,
          loggedIn ? "yes" : "no",
          sessionSlug,
          adminRes ? adminRes.status : "-",
          platformRes ? `${platformRes.status}${platformCount === null ? "" : ` (${platformCount})`}` : "-",
          result,
        ],
        w1,
      ),
    );
    (report.staffLogins as unknown[]).push({
      email: u.email,
      accountRole: u.role,
      expectedLogin: shouldLogIn,
      loggedIn,
      loginStatus,
      loginRedirect: location.replace(BASE.origin, ""),
      sessionRole: user?.role ?? null,
      sessionRestaurant: sessionSlug,
      adminRestaurantStatus: adminRes?.status ?? null,
      adminRestaurantBody: adminRes && adminRes.status !== 200 ? adminRes.body.slice(0, 200) : undefined,
      platformRestaurantsStatus: platformRes?.status ?? null,
      platformRestaurantsCount: platformCount,
      result,
    });
  }

  // ── Booking pages ───────────────────────────────────────────────
  console.log("\nBooking pages (Host: <slug>.localhost)");
  const w2 = [24, 10, 6, 7, 9, 13, 14, 10];
  console.log(row(["slug", "status", "page", "/embed", "/loyalty", "GET /booking", "slots tomorrow", "name shown"], w2));
  report.bookingPages = [];
  const tomorrow = createClock().day(1);
  for (const r of m.restaurants) {
    const host = `${r.slug}.${ROOT_HOST}`;
    const page = await request("GET", "/", { host });
    const embed = await request("GET", "/embed", { host });
    const loyalty = await request("GET", "/loyalty", { host });
    const api = await request("GET", `/api/booking/${r.slug}`);
    const slots = await request("GET", `/api/booking/${r.slug}/slots?date=${tomorrow}&partySize=2`);
    const slotData = json<{ slots?: unknown[] } | unknown[]>(slots);
    const slotCount = Array.isArray(slotData) ? slotData.length : Array.isArray(slotData?.slots) ? slotData.slots.length : null;
    // React escapes & in text, so compare against the escaped name as well.
    const nameShown = page.body.includes(r.name) || page.body.includes(r.name.replace(/&/g, "&amp;"));
    if (page.status >= 500 || embed.status >= 500 || loyalty.status >= 500 || api.status >= 500 || slots.status >= 500) failures += 1;
    console.log(
      row(
        [r.slug, r.status, page.status, embed.status, loyalty.status, api.status, `${slots.status}${slotCount === null ? "" : ` (${slotCount})`}`, nameShown ? "yes" : "no"],
        w2,
      ),
    );
    (report.bookingPages as unknown[]).push({
      slug: r.slug,
      restaurantStatus: r.status,
      page: page.status,
      embed: embed.status,
      loyalty: loyalty.status,
      bookingApi: api.status,
      slotsTomorrow: slots.status,
      slotCount,
      slotsBody: slots.status !== 200 ? slots.body.slice(0, 200) : undefined,
      nameShown,
    });
  }

  // ── Guest accounts ──────────────────────────────────────────────
  console.log("\nGuest accounts (POST /api/my/auth/login, then GET /my)");
  const w3 = [32, 9, 7, 5, 10];
  console.log(row(["e-mail", "password", "login", "/my", "result"], w3));
  report.guestLogins = [];
  for (const a of m.guestAccounts) {
    const jar = new Jar();
    const body = JSON.stringify({ email: a.email, password: a.password ?? "platzeo-local-guest" });
    const login = await request("POST", "/api/my/auth/login", {
      headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) },
      body,
    });
    jar.take(login);
    const my = await request("GET", "/my", { headers: jar.header() });
    const shouldLogIn = a.password !== null;
    const result = expect((login.status === 200) === shouldLogIn && (!shouldLogIn || my.status === 200));
    console.log(row([a.email, a.password ? "yes" : "none", login.status, my.status, result], w3));
    (report.guestLogins as unknown[]).push({ email: a.email, hasPassword: shouldLogIn, loginStatus: login.status, myStatus: my.status, result });
  }

  // ── One request per credential type ─────────────────────────────
  console.log("\nSeeded credentials");
  const w4 = [58, 9, 9, 10];
  console.log(row(["what", "expected", "got", "result"], w4));
  report.credentials = [];
  const check = async (what: string, expected: number | number[], run: () => Promise<Res>, detail?: (res: Res) => unknown) => {
    const res = await run();
    const wanted = Array.isArray(expected) ? expected : [expected];
    const result = expect(wanted.includes(res.status));
    console.log(row([what, wanted.join("/"), res.status, result], w4));
    (report.credentials as unknown[]).push({ what, expected: wanted, status: res.status, detail: detail?.(res), result });
  };
  const slugs = (res: Res) => {
    const data = json<unknown>(res);
    return Array.isArray(data) ? data.map((x: { slug?: string }) => x.slug) : data;
  };

  for (const s of m.secrets.filter((x) => x.group.startsWith("API keys"))) {
    // Revoked: 401. Suspended tenant: 403. Expired trial: undecided, both pass.
    const expected = s.label.includes("Altes Kassensystem")
      ? 401
      : s.label.startsWith("grillhaus-feuerstelle")
        ? 403
        : s.label.startsWith("pizzeria-vesuvio")
          ? [200, 403]
          : 200;
    await check(`API key ${s.label}`, expected, () => request("GET", "/api/v1/restaurants", { headers: { "x-api-key": s.value } }), slugs);
  }

  const bearer = (label: string) => /access_token=(\S+)/.exec(secret("OAuth", label))?.[1] ?? "";
  await check("OAuth access token wp-kathrin", 200, () =>
    request("GET", "/api/v1/restaurants", { headers: { authorization: `Bearer ${bearer("token wp-kathrin")}` } }), slugs);
  await check("OAuth access token wp-fork-expired", 401, () =>
    request("GET", "/api/v1/restaurants", { headers: { authorization: `Bearer ${bearer("token wp-fork-expired")}` } }));
  await check("OAuth access token wp-hafen-revoked", 401, () =>
    request("GET", "/api/v1/restaurants", { headers: { authorization: `Bearer ${bearer("token wp-hafen-revoked")}` } }));

  for (const s of m.secrets.filter((x) => x.group.startsWith("Staff-app sessions"))) {
    const locked = s.label.includes("gesperrt");
    // GET /staff-app/session revokes the token of a locked device, so the
    // locked one is probed through an ordinary endpoint instead.
    await check(`Staff session ${s.label}`, locked ? 401 : 200, () =>
      request("GET", locked ? "/api/admin/restaurant" : "/api/admin/staff-app/session", { headers: { authorization: `Bearer ${s.value}` } }),
      (res) => (locked ? undefined : json<{ user?: { role?: string }; restaurant?: { name?: string } }>(res)),
    );
  }

  const tablet = secret("Staff-app sessions", "alte-muehle · Tablet Empfang");
  const annaQr = m.secrets.find((s) => s.group.startsWith("Loyalty cards") && s.label.startsWith("alte-muehle · anna.schmidt"))?.value ?? "";
  const hafenQr = m.secrets.find((s) => s.group.startsWith("Loyalty cards") && s.label.startsWith("hafenkueche · anna.schmidt"))?.value ?? "";
  const scan = (qrToken: string) => {
    const body = JSON.stringify({ qrToken });
    return request("POST", "/api/admin/loyalty/scan", {
      headers: { authorization: `Bearer ${tablet}`, "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) },
      body,
    });
  };
  await check("Loyalty scan: alte-muehle tablet scans its own card", 200, () => scan(annaQr));
  await check("Loyalty scan: alte-muehle tablet scans a hafenkueche card", 404, () => scan(hafenQr));

  const guestCookie = (label: string) => ({ cookie: `platzeo_guest_session=${secret("Guest sessions", label)}` });
  await check("Guest session cookie anna-active on /my", 200, () => request("GET", "/my", { headers: guestCookie("anna-active") }));
  await check("Guest session cookie anna-revoked on /my", [302, 307], () => request("GET", "/my", { headers: guestCookie("anna-revoked") }));
  await check("Guest session cookie max-expired on /my", [302, 307], () => request("GET", "/my", { headers: guestCookie("max-expired") }));

  for (const s of m.secrets.filter((x) => x.group.startsWith("Guest manage links"))) {
    const url = new URL(s.value);
    const slug = url.hostname.split(".")[0];
    await check(`Manage link ${s.label}`, 200, () => request("GET", `/api/booking/${slug}/manage${url.search}`),
      (res) => json<{ status?: string; reservation?: { status?: string } }>(res));
    await check(`Manage page ${s.label}`, 200, () => request("GET", `/manage${url.search}`, { host: url.host }));
  }

  // Only invite links: the one read-only token check the app has belongs to
  // the invite page. A reset link can only be tried by using it up.
  for (const s of m.secrets.filter((x) => x.group.startsWith("Invite and password-reset") && x.label.startsWith("invite-"))) {
    const url = new URL(s.value);
    const shouldBeValid = s.label === "invite-loewen-owner" || s.label === "invite-muehle-host";
    const res = await request("GET", `/api/auth/accept-invite${url.search}`);
    const valid = json<{ valid?: boolean }>(res)?.valid === true;
    const result = expect(valid === shouldBeValid);
    console.log(row([`Link ${s.label} accepted`, shouldBeValid ? "yes" : "no", valid ? "yes" : "no", result], w4));
    (report.credentials as unknown[]).push({ what: `Link ${s.label}`, expectedValid: shouldBeValid, valid, status: res.status, detail: json(res), result });
  }

  // ── Read sweep: does anything answer 5xx on the seeded data? ─────
  // About 300 requests; --skip-sweep leaves them out on a slow server.
  const sweepWanted = !args.includes("--skip-sweep");
  console.log(sweepWanted ? "\nRead sweep (GET; only 5xx counts as a problem)" : "\nRead sweep skipped (--skip-sweep)");
  report.sweep = [];
  const clock = createClock();
  const [year, month] = clock.today.split("-").map(Number);
  const range = `from=${clock.day(-30)}&to=${clock.today}`;
  const adminPaths = [
    "/api/admin/dashboard",
    "/api/admin/restaurant",
    `/api/admin/reservations?date=${clock.today}`,
    `/api/admin/reservations?date=${clock.day(-1)}`,
    `/api/admin/reservations/summary?year=${year}&month=${month}`,
    "/api/admin/reservations/upcoming?limit=20&includeToday=1",
    `/api/admin/reservations/week?from=${clock.day(-3)}&to=${clock.day(3)}`,
    "/api/admin/guests",
    "/api/admin/tables",
    `/api/admin/tables/availability?date=${clock.day(1)}&time=19:00&partySize=4`,
    "/api/admin/areas",
    "/api/admin/tags",
    "/api/admin/shifts",
    "/api/admin/events",
    "/api/admin/resources",
    "/api/admin/resource-categories",
    `/api/admin/resource-bookings?from=${clock.day(-30)}`,
    "/api/admin/loyalty/program",
    "/api/admin/loyalty/cards",
    "/api/admin/loyalty/rewards",
    `/api/admin/analytics?${range}`,
    `/api/admin/analytics/funnel?${range}`,
    `/api/admin/analytics/loyalty?${range}`,
    "/api/admin/webhooks",
    "/api/admin/webhooks/events",
    "/api/admin/api-keys",
    "/api/admin/staff-app/devices",
    "/api/admin/staff-app/team",
    "/admin/dashboard",
    "/admin/reservations",
    "/admin/calendar",
    "/admin/tables",
    "/admin/guests",
    "/admin/events",
    "/admin/resources",
    "/admin/loyalty",
    "/admin/analytics",
    "/admin/webhooks",
    "/admin/staff-app",
    "/admin/booking-page",
    "/admin/settings",
  ];
  const platformPaths = [
    "/api/platform/restaurants",
    "/api/platform/organisations",
    "/api/platform/users",
    "/api/platform/billing",
    "/api/platform/documentation",
    "/api/platform/settings",
    "/platform/restaurants",
    "/platform/organisations",
    "/platform/users",
    "/platform/billing",
    "/platform/documentation",
    "/platform/settings",
  ];
  const sweeps: [string, string[]][] = [
    ["kathrin.berger@wirtshausgruppe.test", adminPaths],
    ["svenja.petersen@hafenkueche.test", adminPaths],
    ["owner@green-fork.test", adminPaths],
    ["inhaberin@cafe-morgenrot.test", adminPaths],
    ["service@alte-muehle.test", adminPaths],
    ["admin@platzeo.test", platformPaths],
    ["gruppe@wirtshausgruppe.test", platformPaths],
  ];
  for (const [email, paths] of sweepWanted ? sweeps : []) {
    const { jar, user } = await staffLogin(email, "platzeo-local-staff");
    if (!user) {
      failures += 1;
      console.log(`  ${email}: login failed, sweep skipped`);
      continue;
    }
    const tally = new Map<number, number>();
    const bad: string[] = [];
    for (const path of paths) {
      const res = await request("GET", path, { headers: jar.header() });
      tally.set(res.status, (tally.get(res.status) ?? 0) + 1);
      if (res.status >= 500) {
        failures += 1;
        bad.push(`${res.status} ${path}`);
      }
      (report.sweep as unknown[]).push({ as: email, path, status: res.status, body: res.status >= 400 ? res.body.slice(0, 300) : undefined });
    }
    const summary = [...tally].sort((a, b) => a[0] - b[0]).map(([status, n]) => `${n}x ${status}`).join(", ");
    console.log(`  ${email.padEnd(38)} ${summary}${bad.length ? `\n    ${bad.join("\n    ")}` : ""}`);
  }

  const publicPaths: [string, string, string | undefined][] = [];
  for (const r of m.restaurants) {
    const host = `${r.slug}.${ROOT_HOST}`;
    publicPaths.push([r.slug, `/api/booking/${r.slug}/events`, undefined]);
    publicPaths.push([r.slug, `/api/booking/${r.slug}/resources`, undefined]);
    publicPaths.push([r.slug, `/api/booking/${r.slug}/availability?year=${year}&month=${month}&partySize=2`, undefined]);
    publicPaths.push([r.slug, `/api/${r.slug}/loyalty/program`, undefined]);
    publicPaths.push([r.slug, "/manage", host]);
    publicPaths.push([r.slug, "/verify", host]);
  }
  for (const path of ["/", "/preise", "/features", "/dokumentation", "/dokumentation/account-anlegen", "/dokumentation/entwurf-lokal", "/login", "/signup", "/my/login", "/api-referenz", "/status"]) {
    publicPaths.push(["root", path, undefined]);
  }
  const publicTally = new Map<number, number>();
  const publicBad: string[] = [];
  for (const [who, path, host] of sweepWanted ? publicPaths : []) {
    const res = await request("GET", path, { host });
    publicTally.set(res.status, (publicTally.get(res.status) ?? 0) + 1);
    if (res.status >= 500) {
      failures += 1;
      publicBad.push(`${res.status} ${who} ${path}`);
    }
    (report.sweep as unknown[]).push({ as: `public (${who})`, path, status: res.status, body: res.status >= 400 ? res.body.slice(0, 300) : undefined });
  }
  if (sweepWanted) {
    const summary = [...publicTally].sort((a, b) => a[0] - b[0]).map(([status, n]) => `${n}x ${status}`).join(", ");
    console.log(`  ${"public pages and endpoints".padEnd(38)} ${summary}${publicBad.length ? `\n    ${publicBad.join("\n    ")}` : ""}`);
  }

  // ── Summary ─────────────────────────────────────────────────────
  const out =
    option("--out") ??
    (existsSync(join(process.cwd(), "..", ".full-pass")) ? join(process.cwd(), "..", ".full-pass", "evidence", "seed", "check-world.json") : undefined);
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ base: BASE.origin, checkedAt: new Date().toISOString(), failures, ...report }, null, 2), "utf8");
    console.log(`\nDetails: ${out}`);
  }
  console.log(failures === 0 ? "\nEverything answered as expected." : `\n${failures} result(s) differ from what the seed expects. See UNEXPECTED above.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
