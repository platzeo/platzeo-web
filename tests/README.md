# Tests

Three suites, all run from `web/`:

| Command | What it runs | Needs |
| --- | --- | --- |
| `npm run test:unit` | Vitest, pure logic in `tests/unit` | nothing |
| `npm run test:api` | Vitest, real HTTP against the test server, `tests/api` | docker stack |
| `npm run test:e2e` | Playwright (Chromium), `tests/e2e` | docker stack |
| `npm test` | typecheck, lint and unit side by side, then api, then e2e, one summary | docker stack |

## What gets a test

Speed of development comes first. Every test costs time on every run and on
every change of what it checks.

- Test what hurts when it breaks: bookings, tables, money, login and
  permissions, guest data, and bugs that could come back. No tests for copy,
  styling, config, or what TypeScript catches.
- One test per behaviour, at the lowest level that can show it: unit before
  API before browser. When one function decides something for every role or
  route, test the function.
- A browser test runs on a desktop only. The tags `@tablet` (820 px) and
  `@phone` (390 px) add those screens, for tests of layout and touch.
  `@no-desktop` leaves the desktop out.
- Wait for a state, never for a time.

`npm run typecheck` and `npm run lint` cover the test files too: they are part
of the same TypeScript project and the same ESLint config as the app.
`npm test` runs ESLint as its second stage and fails on a warning as well as
on an error (`eslint --max-warnings 0`); `npm run lint` alone only fails on
errors. Where a rule is wrong for one line, the line says why in a comment
next to its `eslint-disable-next-line`.

The docker stack is Postgres and Mailpit from `dev/docker-compose.yml`
(`node scripts/local.mjs up`).

```
npm test                              # everything
npm test -- --only unit,api           # some stages
npm test -- --no-build                # reuse the last test build
npx vitest run --project unit dates   # one unit file
npx vitest run --project api signup   # one API file
npx playwright test booking --project=phone
npx playwright show-report tests/.output/e2e-report
SHOW_KNOWN_BUGS=1 npm run test:api    # known bugs fail with their real message
```

In PowerShell set variables first: `$env:TEST_NO_BUILD = "1"; npm run test:api`.

## The test server

API and browser tests share one server: a production build (`next build
--webpack`, then `next start --hostname localhost`) on
**http://localhost:3200**. Port 3100 is taken by the staff app tooling.

- Database: `platzeo_test` on 127.0.0.1:54329. Never `platzeo_local`, which
  the dev server uses.
- Mail: Mailpit (SMTP 1025, inbox http://localhost:8025).
- Stripe, Apple and Google credentials are empty.
- Process time zone: UTC, like the production box.

All of this comes from the process environment that
`scripts/test-server.mjs` starts the server with (`scripts/test-env.mjs`). It
sets every variable that any `.env*` file defines, so nothing from those files
reaches the server. After starting, the script writes a marker row to
`platzeo_test` and reads it back through the server's API; if the server is
connected to another database the run stops there.

The build goes to `.next`, the dev server's to `.next/dev`. Next 16 keeps the
two apart, so the dev server on port 3000 keeps running.

The suites start the server themselves. Before each run they apply pending
migrations to `platzeo_test` and rebuild when a file in `app`, `components`,
`lib`, `public` or the config changed since the last test build (about three
minutes). `TEST_NO_BUILD=1` or `--no-build` skips that when only tests
changed; the server then runs the older build, and the sweep over the admin
and platform routes skips routes that are on disk but not in that build. This
build leaves type errors to `npm run typecheck`.

```
npm run test:server             # build if needed and start
npm run test:server -- status
npm run test:server -- stop
npm run test:server -- logs
npm run test:server -- start --rebuild
```

The server keeps running after a suite, so the next run starts fast. Logs are
in `tests/.output/server/`. One API or browser run happens at a time; a second
one waits for the lock in `tests/.cache/run.lock`.

Hosts: `localhost:3200` is the main site. A restaurant's own site is
`<slug>.localhost:3200`. A browser resolves that name itself; Node does not,
so API tests send requests to `localhost` with a `Host` header
(`tenantRequest`).

A production build sets its session cookies for `.platzeo.de` with `Secure`.
The cookie jar of the API helpers ignores both attributes, and the browser
fixture removes the `Domain` attribute on the way in. Nothing else about the
login flow is changed.

## Data

Tests create what they need with `tests/helpers/fixtures.ts`, always with
unique slugs and addresses, or through the app's own flows when the flow is
what is being tested (signup, booking).

- **API tests** run one file after the other. A file calls `resetDb()` in
  `beforeAll` and builds its world from there.
- **Browser tests** run in parallel. The database is emptied once per run;
  every test creates its own restaurant and never assumes it is alone.

`resetDb({ seed: true })` loads the seed world (`lib/db/seed.ts`, through
`scripts/local.mjs seed --db platzeo_test`). The first call runs the seed and
stores a copy of every table; later calls restore that copy in milliseconds.
The copy is rebuilt when the seed, the schema or a migration changes. So far
only `tests/api/helpers.api.test.ts` loads it, to check that it loads. The seed's accounts are listed in `.full-pass/LOGINS.md`.

Mail: every address a test uses comes from `uniqueEmail()` and ends in
`@platzeo-test.example`. The Mailpit inbox is shared with the dev server;
`clearInbox()` only deletes mail to that domain.

Several checkouts can run the suites at the same time. Give each one its own
slot, 1 to 9, for every command:

```sh
PLATZEO_TEST_SLOT=2 npx vitest run --project api tests/api/booking-language.api.test.ts
```

Slot 2 means port 3220, the database `platzeo_test_2` and mail to
`@platzeo-test-2.example`. Without a slot it is port 3200 and `platzeo_test`.

## Known bugs

A test that exposes a real bug stays in, asserting the correct behaviour, and
is registered with `knownBug("TT-011", "…", …)`. It is expected to fail. The
suite stays green while the bug exists and turns red when it is fixed, which
is the signal to change `knownBug(...)` back to `it(...)` or `test(...)`. The
id names the finding in `.full-pass/findings/`. `npm test` counts these
separately. For a bug that shows at some widths only, call
`knownBugIn(["phone"], "TT-018")` at the top of a browser test.

`SHOW_KNOWN_BUGS=1` runs them as ordinary tests, so each fails with its real
message.

## Adding a test

Unit test, `tests/unit/<name>.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { addDaysStr } from "@/lib/dates";

describe("addDaysStr", () => {
  it("rolls over the year", () => {
    expect(addDaysStr("2026-12-31", 1)).toBe("2027-01-01");
  });
});
```

Unit tests run with `TZ=UTC`. Code under test must not depend on the process
time zone; `tests/unit/dates.test.ts` shows how to check that.

"Today" is the restaurant's day (Europe/Berlin), not the UTC day:
`tests/unit/no-utc-day.test.ts` fails on any new
`.toISOString().split("T")[0]` or `.toISOString().slice(0, 10)` in `app`,
`lib` and `components` that is not on its list of exceptions, each with a
reason. A route handler that reads the clock can be tested without a database:
`tests/unit/admin-today.test.ts` calls it against `tests/helpers/fake-db.ts`
with `vi.setSystemTime()` shortly after midnight and on the days the clocks
change.

API test, `tests/api/<name>.api.test.ts`:

```ts
import { beforeAll, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { resetDb } from "../helpers/db";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, tenantRequest } from "../helpers/http";

let home: OwnedRestaurant;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
});

it("the owner sees the tables", async () => {
  const jar = await login(home.owner.email, home.owner.password);
  const res = await request("/api/admin/tables", { jar });
  expect(res.status).toBe(200);
});

it("the booking page is up", async () => {
  expect((await tenantRequest(home.restaurant.slug, "/")).status).toBe(200);
});
```

Browser test, `tests/e2e/<name>.spec.ts`. Import `test` and `expect` from
`./fixtures`, not from `@playwright/test`:

```ts
import { tenantUrl } from "../helpers/env";
import { createOwnedRestaurant } from "../helpers/fixtures";
import { expect, expectNoHorizontalOverflow, loginAs, test } from "./fixtures";

test("the dashboard fits the screen", async ({ page, context, issues }) => {
  const home = await createOwnedRestaurant();
  await loginAs(context, home.owner.email, home.owner.password);
  await page.goto("/admin/dashboard");
  await expect(page.getByRole("heading", { name: "Übersicht" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(issues.all()).toEqual([]);
});
```

Screens are chosen with tags: `test("…", { tag: ["@tablet", "@phone"] }, …)`,
see "What gets a test". A failed test runs once more to record a trace and
fails the run even if it passes then. Screenshots, traces and the HTML report
of failed tests are in `tests/.output/`.

## Helpers

`tests/helpers/env.ts`
- `TEST_ORIGIN`, `TEST_HOST`, `TEST_PORT`, `TEST_DATABASE_URL`, `MAILPIT_URL`
- `tenantHost(slug)`, `tenantOrigin(slug)`, `tenantUrl(slug, path)`
- `uniqueSlug(prefix)`, `uniqueEmail(prefix)`, `uniqueId()`

`tests/helpers/db.ts`
- `db`, `sql`, `schema`: Drizzle and postgres.js on `platzeo_test`, with the
  app's schema. Do not import `@/lib/db` in tests.
- `resetDb({ seed? })`: empty every table, optionally load the seed world.
- `snapshotDb(name, label?)`, `restoreSnapshot(name)`, `snapshotLabel(name)`,
  `dropSnapshot(name)`: named copies of every table, for a starting state
  that is expensive to build.
- `closeDb()`: done for you in API tests.

`tests/helpers/fixtures.ts`
- `createRestaurant(overrides)`: a bare, active restaurant.
- `createBookableRestaurant(overrides)`: open daily 11:00 to 22:00, three
  tables, instant confirmation. Returns `{ restaurant, tables, shifts }`.
- `createOwnedRestaurant(overrides)`: the same plus `owner`.
- `createUser({ role, restaurantId, … })`, `createPlatformAdmin()`: accounts
  that can log in; return `{ user, email, password }`. Platform admins get a
  two-factor login, others with `twoFactor: true`.
- `createApiKey(userId, restaurantId)`: a `plz_live_…` key.
- `createStaffToken(userId, { deviceForRestaurantId, ttlMs, revoked })`: a
  `plz_staff_…` staff app token.

`tests/helpers/http.ts`
- `request(path, options)`: a request to the test server. Options: `method`,
  `json`, `form`, `body`, `headers`, `jar`, `host`, `bearer`, `apiKey`, `ip`,
  `followRedirects`. Returns `{ status, headers, body, json(), location,
  setCookies }`. Redirects are not followed unless asked, and never off the
  test server.
- `tenantRequest(slug, path, options)`: the same on a restaurant's host.
- `requestUrl(url, options)`: for an absolute URL on the test server.
- `CookieJar`
- Each request gets a random client address, so the server's rate limiter
  stays out of the way. Pass `ip` to test the limiter.

`tests/helpers/auth.ts`
- `login(email, password)`: the real next-auth credentials flow, with the
  code when the account has a two-factor login; returns a cookie jar, cached per account. Throws when the login fails.
- `tryLogin(email, password)`: the same without throwing.
- `sessionOf(jar)`, `forgetLogins()`
- `staffRequest(token, path, options)`, `apiKeyRequest(key, path, options)`

`tests/helpers/two-factor.ts`
- `giveTwoFactor(userId)`: switches the two-factor login on, as the setup
  leaves it. `freshCode(email)`: a code the server accepts right now.

`tests/helpers/mailpit.ts`
- `waitForMail({ to, subject?, timeoutMs? })`: newest matching mail with
  `subject`, `html`, `text`, `links`.
- `mailsTo(to)`, `expectNoMail(to)`, `clearInbox(to?)`
- `mailLink(mail, pattern)`: first link that matches.
- `toTestUrl(link)`: maps `https://<slug>.platzeo.de/…` and
  `https://www.platzeo.de/…` onto the test server.

`tests/helpers/fake-smtp.ts`
- `startFakeSmtp()`: a mail server for code that runs in the test process. It
  accepts, refuses the address, asks to try later, says nothing, or is closed.
- App code in the test process shares the mail outbox with the test server.
  Put its clock a day ahead (`vi.useFakeTimers({ toFake: ["Date"] })`), then
  the server, on the real clock, leaves the rows alone. `guestMailSettled()`
  in `tests/helpers/events.ts` waits for the mails the server sends.

`tests/helpers/routes.ts`
- `apiRoutes("app/api/admin")`, `routeCalls(routes)`: the route files on
  disk with their methods, for sweeps over every route.

`tests/helpers/known-bug.ts`
- `knownBug(finding, name, fn)` for Vitest.

`tests/helpers/fake-db.ts` (unit tests only)
- `fakeDb()`: a stand-in for `db` of `@/lib/db` that answers each query with
  the next queued result (`answer(...)`) and records how it was built
  (`calls()`, `wheres()`, `params()`). Mock `@/lib/db` with it to call a route
  handler directly.
- `renderSql(fragment)`: text and bound values of a Drizzle expression.

`tests/e2e/fixtures.ts`
- `test`, `expect`
- fixture `issues`: `consoleErrors`, `pageErrors`, `failedRequests`,
  `blockedRequests`, `all()`.
- fixture `partnerSite(html)`: serves a page from another origin, for embeds.
- `expectNoHorizontalOverflow(page)`
- `loginAs(context, email, password)`: log in without the form.
- `loginThroughForm(page, email, password)`
- `knownBug(finding, title, body)`, `knownBugIn(projects, finding)`
- Requests to any host but the test server are blocked.

## Billing tests

`tests/api/billing-*.api.test.ts` and `tests/unit/billing.test.ts`. No test
talks to Stripe: there is no key in the environment, and the Stripe client is
a fake.

- `billing-quota`: real HTTP against the test server. Counting at the limit,
  pack credits, bookings above the limit, the third month in a row, parallel bookings, release on cancel, what
  a guest sees while booking is closed, the billing routes per role.
- `billing-webhook`: one signed fixture per webhook path. Events are built
  in `tests/fixtures/stripe/events.ts` (shape of API version
  2026-03-25.dahlia), signed with a test secret through the SDK's own
  helper, and posted to the route handler.
- `billing-cron`: the cron with a clock the test moves; each mail once.
- `billing-stripe`: what the app would ask Stripe to do, against
  `tests/helpers/fake-stripe.ts`, which records every call.

The last three call the app's own code inside the test process, because the
test server runs with an empty webhook secret (on purpose), the cron needs a
clock that can be moved, and the Stripe operations need the fake.
`tests/helpers/billing.ts` points that code at `platzeo_test` and Mailpit
before it is loaded and exposes it as `billing`. Use it only where HTTP
cannot do the job. It also has the fixtures for billing states:
`createOrg`, `createTrialOrg`, `createOrgRestaurant`, `setUsage`,
`grantCredits`, `deliver(event)` and `mailText(mail)` (the app sends HTML
only, so `mail.text` is empty).

### The billing page

- `tests/unit/billing-page-texts.test.ts`: the sentence for every billing
  state, the order of the admin notice, the German message for every answer
  of the billing routes.
- `tests/api/billing-page.api.test.ts`: the status and invoices routes per
  role, the downgrade choice, and the invoice list against the fake client.
- `tests/e2e/billing.spec.ts` and `pricing-button.spec.ts`: the page in
  every state and the paths of the pricing button.
  `tests/e2e/billing-world.ts` builds an organisation in a given state for
  them (`billingWorld`, `member`, `ledger`).

The test server has no Stripe key, so in the browser every route that needs
Stripe answers 503 and the tests check the German message. Where a test
needs what Stripe would answer (invoice preview, invoice list), it fulfils
that one route with `page.route` and says so in its title.

`BILLING_SHOTS=<folder> npx playwright test billing` also saves a full-page
screenshot of every state per width into that folder.

## Event pipeline tests

`tests/api/events-*.api.test.ts` and `tests/unit/events.test.ts` cover the
audit log, the event stream and push (`lib/events`).

- `events-audit`: one entry per action with the right actor (person, device,
  guest, cron, platform staff, API key) and without secrets; who may read
  the log; filters; paging over 12,000 entries; retention.
- `events-stream`: `GET /api/admin/stream` as a session and as a device,
  permissions, the day plan, another restaurant, `Last-Event-ID`, the
  connection cap, the heartbeat (every second on the test server, every 25
  in production).
- `events-multiprocess`: starts a second server process of the same build on
  port 3217 (slot 0), checks that a change taken by one process reaches the stream of
  the other, then kills and restarts it and lets a client recover. The test
  server itself is never restarted.
- `events-push`: the test server runs with `PUSH_TRANSPORT=fake`, which sends
  nothing; the tests read `push_deliveries` to see what would have gone to
  which device. Nothing talks to Google.

`tests/helpers/events.ts`
- `openStream({ jar | bearer, lastEventId?, port?, accept?, query? })`: opens
  the stream; `waitFor(match)`, `expectNone(match)`, `waitClosed()`,
  `lastEventId()`, `close()`. `change(topic, id?)` builds a matcher.
- `auditMark()`, `auditSince(mark)`, `auditOf(restaurantId, action?)`,
  `secretsIn(rows, extra?)`.
- `deliveriesFor(reservationId, kind?)`, `outboxFor(reservationId)`,
  `drainPush()`, `registerToken(bearer, token)`, `sent(rows)`.

## Access tests

Team, roles, devices and API keys in the restaurant admin.

- `tests/unit/describe.test.ts`: which permission builds on which, the
  summaries in plain words, the device presets, the German text for every
  error code of the team, role, device and key routes.
- `tests/e2e/access.spec.ts`: invite, accept and log in with the role; change
  a role; remove a person and see session and device stop; build, assign,
  rename, copy and delete a custom role; pair a device with a scope and change
  it; create, use and revoke an API key. Each with its guard rails.
- `tests/e2e/access-shell.spec.ts`: what the sidebar offers per role, the
  restaurant switcher by keyboard, the pages for no access, no restaurant, a
  lost and a locked restaurant, entering as organisation owner, platform admin
  and support, the account form.
- `tests/api/access-hardening.api.test.ts`: malformed ids and bodies, the
  password change.

The browser tests create their restaurants inside an organisation
(`createOrganisation` in `tests/helpers/roles.ts`): a restaurant without one
answers 409 to the billing notice on every admin page, which shows up as a
console error. `ACCESS_SHOTS=<folder>` writes one screenshot per screen and
width, for reading by a person:

```
ACCESS_SHOTS=../shots npx playwright test access
```

## Files that must not be deployed

`tests/` (including `tests/.output` and `tests/.cache`), `vitest.config.ts`,
`playwright.config.ts` and `scripts/test-*.mjs` are development only. The
deploy rsync uploads the whole folder, so they need an exclude there.
