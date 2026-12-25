# platzeo-web

The Platzeo web app: online table reservations for restaurants. One Next.js
app serves all of it:

- the marketing site at https://www.platzeo.de
- every restaurant's booking page at `https://<slug>.platzeo.de`, and the
  embeddable widget (`<slug>.platzeo.de/embed`, loaded by `public/widget.js`)
- the restaurant admin (`/admin`): calendar, reservations, tables, guests,
  events, resources, loyalty, analytics, billing, webhooks, staff app
- the platform admin (`/platform`) for Platzeo's own team and organisation
  owners
- guest accounts (`/my`), loyalty cards with Apple and Google Wallet passes
- billing with Stripe
- the public API (`/api/v1`, API key or OAuth token), the OAuth server at
  `oauth.platzeo.de` and the MCP server for AI assistants at `mcp.platzeo.de`
- the backend of the staff app (pairing, sessions, live updates, push via
  Firebase)
- cron jobs: reminders, billing, event push, cleanup

Most of the UI and the API messages are German.

Part of Platzeo. The other repositories:
[platzeo-staff-app](https://github.com/platzeo/platzeo-staff-app),
[platzeo-wordpress-plugin](https://github.com/platzeo/platzeo-wordpress-plugin),
[platzeo-status](https://github.com/platzeo/platzeo-status) and
[platzeo-infra](https://github.com/platzeo/platzeo-infra), which has the
overview of how they fit together.

## Stack

Next.js 16 (App Router, webpack build), React 19, TypeScript, Tailwind 4,
PostgreSQL 18 with Drizzle ORM (postgres.js driver), Auth.js 5, Stripe,
nodemailer, sharp, passkit-generator. Tests: Vitest and Playwright. CI uses
Node 22.

This Next version differs from what most examples show. Read `AGENTS.md`
before changing framework-level code. The middleware file is `proxy.ts`.

**Always build with webpack** (`npm run build` = `next build --webpack`).
Turbopack mis-bundles `sharp`, and every route that imports it answers 500.

## How requests are routed

`proxy.ts` runs on every request:

- `platzeo.de`, `www.platzeo.de` and `localhost` are root hosts: marketing
  site, `/admin`, `/platform`, `/my`, the APIs.
- Any other host is a restaurant: `<slug>.platzeo.de/<path>` is rewritten to
  `/<slug>/<path>`. Only the booking page and `manage`, `embed`, `loyalty`
  and `verify` exist there. Reserved slugs (`app/api/signup/reserved-slugs.ts`,
  kept in step with `SYSTEM_PREFIXES` in `proxy.ts`) answer 404.
- `mcp.platzeo.de` goes to `/api/mcp`; the OAuth discovery documents under
  `/.well-known/` work on every host.
- `/admin` and `/platform` need a staff login, `/my` a guest session. Machine
  requests (API key, bearer token, cron, health) skip the login redirects.
- It also rejects bad hosts, wrong methods (405 with `Allow`), malformed JSON
  bodies and bodies over the limit (413) before a route sees them.

Locally, `<slug>.localhost:3000` works as a restaurant host.

## Code layout

```text
app/                 routes: marketing pages, [slug]/ (booking pages),
                     admin/, platform/, my/, api/ (admin, booking, billing,
                     cron, health, loyalty, mcp, my, oauth, platform, v1 ...)
components/          UI by area: admin, booking, platform, marketing, ui
lib/                 domain logic: db/ (schema.ts, seed/), permissions/,
                     availability, billing/, loyalty/, oauth/, mcp/, events/
                     (audit, realtime, mail, push), webhooks
drizzle/             hand-written SQL migrations, NNNN_name.sql
scripts/             local.mjs, test runners, run-migrations.sh,
                     activate-slot.sh, schema drift check, Stripe setup
deploy/              systemd unit platzeo@.service, blue/green setup script
dev/                 docker compose for the local stack
tests/               unit/, api/, e2e/, setup/ (see tests/README.md)
public/              static files, widget.js, the WordPress plugin zip
```

## Running it locally

**Do not use `npm run dev`.** It opens an SSH tunnel to the production
database, and `web/.env` holds production settings (SMTP, live Stripe keys).
Use the local stack instead:

```sh
npm ci
node scripts/local.mjs up      # Postgres on 127.0.0.1:54329, Mailpit on :1025 / http://localhost:8025
node scripts/local.mjs reset   # empty database, all migrations, seed data
node scripts/local.mjs dev     # http://localhost:3000
```

`local.mjs` sets the local `DATABASE_URL` itself. Everything else is read
from `.env.local` and then `.env`, so create `web/.env.local` first with
Mailpit as SMTP (`SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`) and empty Stripe
keys, so nothing reaches real customers or Stripe. DEPLOY.md, section "Local
dev", has the full list.

Other `local.mjs` tasks: `down`, `migrate`, `drift` (compares the migrated
database with `schema.ts`), `seed`, `fresh`, `testdb`, `psql`, `staff-link`,
`check-world`. The docker compose file has an optional `wp` profile with a
WordPress on port 8088 for testing the plugin.

Seed logins are local only; `lib/db/seed/guard.ts` refuses to seed anything
but the local and test databases on port 54329.

## Environment variables

`.env.example` lists them. By purpose:

- database: `DATABASE_URL`
- auth: `AUTH_SECRET`, `TWO_FACTOR_KEY` (`openssl rand -base64 32`), `AUTH_URL`, `AUTH_TRUST_HOST`, `AUTH_COOKIE_DOMAIN`,
  `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`
- URLs: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_DEMO_SLUG`,
  `OAUTH_PUBLIC_URL`, `MCP_PUBLIC_URL`
- Stripe: `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`,
  `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*`, `STRIPE_PORTAL_CONFIGURATION`,
  `STRIPE_COUPON_FOUNDING_PARTNER`, `BILLING_ALERT_EMAIL`
- mail: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`,
  `SMTP_FROM`
- cron: `CRON_SECRET`
- loyalty and wallets: `LOYALTY_SHORT_HASH_SECRET`, `APPLE_WALLET_*`,
  `APPLE_APNS_*`, `GOOGLE_WALLET_*`
- push to the staff app: `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`,
  `FCM_PRIVATE_KEY`, `PUSH_TRANSPORT` (`fcm`, `fake` or `off`)
- other: `RESTAURANT_TIMEZONE` (default Europe/Berlin), `TRUSTED_PROXY_HOPS`,
  `WEBHOOK_ALLOW_LOOPBACK`

Production's `.env` lives on the server in `/opt/platzeo/shared/.env` and is
edited by hand; no deploy touches it.

## Database

The schema is `lib/db/schema.ts`. Migrations are hand-written, idempotent SQL
files in `drizzle/`: take the next free number, guard with `IF NOT EXISTS` or
`DO $$ ... $$`, and keep the file in step with `schema.ts`. Check with
`node scripts/local.mjs drift`.

**Never run `drizzle-kit generate`, `push` or `migrate`.** The drizzle meta
journal is frozen at 0003 and would be corrupted; `npm run db:migrate`
deliberately fails. `scripts/run-migrations.sh` applies pending files in
order, each in one transaction, and records them in `_migrations`.

## Tests

```sh
npm run typecheck
npm run lint
npm run test:unit        # Vitest, no server
npm test                 # everything: typecheck, lint, unit, test server, API, e2e
```

`npm test` builds the app and starts it on http://localhost:3200 against the
`platzeo_test` database of the local stack, with Mailpit for mail. It reads
no `.env` file. Flags: `--only`, `--no-build`, `--stop`. Reports go to
`tests/.output`. tests/README.md explains the suites.

## CI and deploy

- **CI** (`.github/workflows/ci.yml`): on every push to master and every pull
  request: type check and unit tests in one job, ESLint with no warnings and
  the production build in another.
- **Full suite** (`full-suite.yml`): on every pull request that is no draft,
  nightly at 01:30 UTC and by hand. The API tests and the browser tests in six
  parallel jobs. Skips a night when master has not changed since the last green
  run; uploads the reports when something fails.
- **Chosen tests** (`tests.yml`): some files on a branch that is still being
  built, `gh workflow run tests.yml --ref <branch> -f api="series no-shows"
  -f browser="calendar"`.
- **Deploy** (`deploy.yml`): by hand only, from master, type `deploy` to
  confirm. Builds in the runner, uploads into the slot that isn't live
  (3600 or 3601), installs production dependencies, runs the migrations, and
  `scripts/activate-slot.sh` switches nginx over only after the new slot
  passes its health and page checks. A deploy has no downtime, and a
  release that fails its checks never goes live.

Before a deploy whose migrations change existing rows: take a dump and try
the migrations on a copy first. Nothing does that automatically.

Repository settings the deploy needs: secrets `DEPLOY_SSH_KEY` and
`DEPLOY_KNOWN_HOSTS`, variables `DEPLOY_HOST` and `DEPLOY_USER`.

## More documentation

- [DEPLOY.md](DEPLOY.md): the server, deploys, migrations, seeding,
  production settings, cron jobs, domains
- [DESIGN.md](DESIGN.md): the design system
- [tests/README.md](tests/README.md): the test suites
- `/dokumentation` and `/api-referenz` on the site: the docs restaurants and
  API users read

## Licence

[AGPL-3.0](LICENSE): use it, change it, run it. Whoever offers a changed version
over the network publishes the changes.

The plugins in `integrations/` carry the licence their system asks for. The name and
logo of platzeo, the fonts and the photos in `public/photos` are not part of it.
