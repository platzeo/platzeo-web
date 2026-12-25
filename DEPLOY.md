# Deployment Guide

## Server

- **Host:** the colo web VM `web.rath.li` (since 2026-09-19; address, user and key are at the top of `deploy.ps1`). It is shared with other services and also serves `platzeo.rbm.systems`.
- **SSH:** user `ubuntu`, key only, with `sudo`; the app directory belongs to the service user `platzeo` and is closed to everybody else.
- **App path:** two slots, `/opt/platzeo/slot-3600` and `/opt/platzeo/slot-3601`. One is live; `/opt/platzeo/active-port` names it and `/opt/platzeo/web` links to it. `.env`, `public/uploads` and the staff APKs live in `/opt/platzeo/shared` and each slot links to them.
- **Process:** systemd template `platzeo@.service` (from `deploy/platzeo@.service`, user `platzeo`), one instance per slot: `platzeo@3600`, `platzeo@3601`. Only the live one runs. No pm2.
- **Port:** the slot's port on `localhost`. nginx proxies to the upstream `platzeo_app`, which `/etc/nginx/conf.d/platzeo-upstream.conf` points at the live port (site file `/etc/nginx/sites-available/platzeo`)
- **Database:** PostgreSQL 18 in the docker container `platzeo-db`, port 5432, DB `platzeo`, reachable only from localhost

---

## Deploy

Two ways, the same steps:

- From GitHub: the workflow "Deploy" of this repository (Actions tab, "Run workflow", type `deploy`). It is started by hand only and deploys `master`. It signs in with a key of its own, stored as the repository secret `DEPLOY_SSH_KEY`.
- From the owner's machine, one command from the folder above `web/`:

```powershell
.\deploy.ps1
```

Neither takes a dump or tries new migrations on a copy first. Do that by hand before a deploy whose migrations change existing rows.

**Legal texts.** If the deploy ships a change to the wording of `/agb` or `/datenschutz`, set `LEGAL_TEXTS_DATE` in `lib/legal-texts-date.ts` to the deploy day (`YYYY-MM-DD`) and commit it before you deploy. Both pages print it as "Stand". A change to the AGB also needs the mail to existing customers six weeks before it takes effect (AGB section 19); the deploy does not send it.

What it does, in order:

1. **Local build** – `npm run build` in `web/` (= `next build --webpack`; the server has too little RAM to build, and Turbopack mis-bundles `sharp`). The `.next` artifact is shipped.
2. **rsync** `web/` → the slot that is not live (`/opt/platzeo/slot-<port>/`) with `--delete`, excluding `.git`, `node_modules`, `.next/cache`, `.next/dev`, `.env*`, the local-only folders and files (`dev/`, `tests/`, test reports and test configs) and `public/uploads`. The files arrive owned by `platzeo`. Anything on the server that is not excluded and not in the repo is wiped – add an exclude before introducing new on-disk state.
3. **`npm ci --omit=dev`** on the server, as user `platzeo` (lockfile-exact, production deps only).
4. **`scripts/run-migrations.sh`**, as user `platzeo` – applies pending SQL migrations (see below).
5. **`scripts/activate-slot.sh <port>`**, as root. It starts `platzeo@<port>` and checks it: `/api/health` (a `select 1` through the app's DB pool) for up to 60 s, then the home page, `/login` and the booking page of one live restaurant, all asked for under their public host names. Only when every check passes does it point the nginx upstream at the new port and reload nginx, record the port in `active-port`, move the `web` link, make the new instance the one that starts on boot and stop the old one after 20 s. If a check fails, the new slot is stopped again and the old version stays live. Either way there is no 502 during a deploy. Open event streams on the old process end when it stops; the clients reconnect to the new one.

The unit runs `next start --port <port> --hostname localhost` with `NODE_ENV=production` and `TZ=Europe/Berlin`. The host name must stay `localhost`: `proxy.ts` rewrites restaurant subdomains to it, and with any other bind name every `<slug>.platzeo.de` page answers 500.

Migrations (step 4) run while the old version is still live, as before, so they still have to work with the code that is running.

The setup was done once with `deploy/setup-blue-green.sh`, which moved the old single directory into the slots without downtime and keeps a backup of the nginx files it changed under `/root/blue-green-backup-<date>`.

The deploy script never touches `/opt/platzeo/shared/.env`.

---

## Database migrations

- Migrations are **hand-written SQL** in `web/drizzle/NNNN_name.sql`. Pick the next free number, write idempotent SQL (`IF NOT EXISTS`, `DO $$ … $$` guards) and keep it in sync with `lib/db/schema.ts`.
- `scripts/run-migrations.sh` runs each pending file with `psql --single-transaction -v ON_ERROR_STOP=1`, records it in the `_migrations` table as `drizzle:<file>` only after success, and aborts the run on the first failure.
- **Never** run `drizzle-kit generate`, `push` or `migrate` – the drizzle meta journal is frozen and `db:push` used to hang on interactive prompts over SSH. The `db:migrate` npm script deliberately exits 1.
- To apply migrations by hand: log in as in `deploy.ps1` and run `sudo -u platzeo bash /opt/platzeo/web/scripts/run-migrations.sh` (the live slot) (only `platzeo` can read `.env`).

## Seeding

The seed is for the local docker databases only. It truncates every application table, so `lib/db/seed/guard.ts` refuses any database that is not `platzeo_local`, `platzeo_test` or `platzeo_audit` on `127.0.0.1:54329`. There is no override: production, the SSH tunnel on port 15432 and every other host are refused, whatever is set.

Run it with `node scripts/local.mjs seed` (or `reset`, which drops the database, migrates from zero and seeds). That script sets `ALLOW_SEED=1` and the local `DATABASE_URL` itself. `npm run db:seed` on its own reads no env file at all, not even `web/.env`: without `ALLOW_SEED=1` and a local `DATABASE_URL` set in the shell the guard refuses it before it connects.

The seeded users have fixed passwords that are meant for local use only; nothing is generated. The seed prints the staff and the guest password when it finishes, and when a `.full-pass/` folder sits next to `web/`, `local.mjs seed` also has it write every login to `.full-pass/LOGINS.md`.

---

## Production environment

Stored at `/opt/platzeo/shared/.env` on the server (each slot links to it) – hand-edited, never deployed, never committed. Keys (values live in the access vault):

```
DATABASE_URL=postgresql://platzeo:<pass>@localhost:5432/platzeo
PORT=3600
AUTH_SECRET=<secret>
TWO_FACTOR_KEY=<32 random bytes, base64: encrypts the two-factor secrets; never change it>
AUTH_URL=https://www.platzeo.de
SMTP_HOST=mail.rath.li
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=noreply@platzeo.de
SMTP_FROM=noreply@platzeo.de
SMTP_PASS=<pass>
CRON_SECRET=<secret>
MONITOR_SECRET=<secret, for GET /api/health/jobs>
CERTIFICATE_SECRET=<secret, for /api/custom-domains/certificates>
STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET / STRIPE_PRICE_* / STRIPE_PORTAL_CONFIGURATION
BILLING_STARTS_ON=<YYYY-MM-DD, set together with the Stripe keys: no trial ends without it, or sooner than 14 days after it>
STRIPE_TAX_RATE_ID=<txr id printed by scripts/stripe-setup.mjs: the 19 % inclusive VAT rate>
STRIPE_COUPON_FOUNDING_PARTNER=<optional, default platzeo_founding_partner>
STRIPE_CONNECT_SECRET_KEY / STRIPE_CONNECT_PUBLISHABLE_KEY / STRIPE_CONNECT_WEBHOOK_SECRET=<payments by guests; off while one is empty, see .env.example>
BILLING_ALERT_EMAIL=<address for failed webhook events and disputes>
LOYALTY_SHORT_HASH_SECRET, APPLE_WALLET_*, GOOGLE_WALLET_*
ERROR_REPORT_DSN=<DSN of the GlitchTip project platzeo-web; empty = no error reports>
```

`.env`, `.env.local` and `.env.production` are git-ignored; `.env.example` documents the keys.

### Error reports

Errors of the server, the cron jobs, the queues, the Stripe webhook and the browsers go to GlitchTip (`https://errors.neode.sk`, project `platzeo-web`), see `lib/error-report`. `scrub.ts` there decides what a report may say: no names, addresses, tokens or request data. When a message comes out as `…`, add the missing technical word to `words.ts`. The number on an error page is the tag `reference` of the report. The commit is compiled into the build (`next.config.ts`).

### Cron

Installed on 2026-10-09. The scheduled work of the app runs from `/etc/cron.d/platzeo-app` as the user `platzeo`. Each line calls one cron route through `/usr/local/bin/platzeo-cron.sh`, which reads `CRON_SECRET` from `/opt/platzeo/shared/.env` and calls the live slot on the machine itself (`http://[::1]:<active-port>`, with the host name `www.platzeo.de`), not through nginx. The two files are kept in the infrastructure repository (`nginx/platzeo-cron.sh`, `nginx/platzeo-app.cron`); a change there has to be copied to the server by hand.

| When (server time, UTC) | Route | What it does |
| --- | --- | --- |
| every minute | `events?job=push` | push notifications for the staff app, outgoing webhooks and their retries, mails to restaurants, holds, refunds and cards of guests' payments |
| every 15 minutes | `reminders` | reminder mails to guests, open requests, expired confirmations |
| hourly at :07 | `billing` | trial, payment and usage mails, due downgrades, pauses |
| 03:23 | `billing?job=nightly` | reconcile with Stripe, ledger check, comparison of guests' payments with Stripe, pruning of the Stripe event log |
| 03:41 | `events?job=prune` | audit log, realtime events, push rows, webhook outbox and delivery log, rate-limit windows, used-up links, old sessions and tokens, guest retention |

Every job can run as often as you like; every mail goes out once. The log is `/var/log/platzeo-cron.log`: a run whose counters are all zero writes nothing, a run that did something writes its answer, a failed call writes the error.

Each job writes a heartbeat (`cron_heartbeats`, `lib/cron.ts`). `GET /api/health/jobs` with `MONITOR_SECRET` answers 503 when a job is late, a queue is stuck or grows, or the database is away, and names it in `problems`. Our monitoring asks it.

The secret is accepted in the `Authorization` header only. A call with `?token=<secret>` gets 401; every cron route answers `{"error":"Unauthorized"}` to it. To call a job by hand: `sudo -u platzeo /usr/local/bin/platzeo-cron.sh "reminders"`.

The Stripe variables in the list above are not set on the server, so checkout is not configured and no trial ends.

Order when Stripe is set up: run `node scripts/stripe-setup.mjs` against the account first (it creates the prices, the 19 % inclusive tax rate and the founding-partner coupon, and prints the env lines), put the printed lines and `BILLING_STARTS_ON` (that day) into the server `.env`, then deploy or restart. Without `STRIPE_TAX_RATE_ID` invoices carry no VAT line and the server logs that once; a founding partner's checkout fails with a Stripe error until the coupon exists. A subscription that was started before the tax rate was set gets it at its next plan change.

## Local dev

Use the local docker stack. Its database is always the local one:

```bash
cd web
node scripts/local.mjs up      # Postgres on 127.0.0.1:54329, Mailpit on 1025 / 8025
node scripts/local.mjs migrate
node scripts/local.mjs seed
node scripts/local.mjs dev     # next dev (webpack) on http://localhost:3000
```

`scripts/local.mjs` has the local database URL built in and does not read it from `.env`. Only the database is fixed: `local.mjs dev` starts `next dev`, which takes every other key from the env files, `.env.local` before `.env`. On a checkout without `web/.env.local` that means `web/.env`: the real SMTP account and the live Stripe key, so mails go out to real addresses and checkout reaches Stripe. Before the first `local.mjs dev`, create `web/.env.local` with Mailpit as the mail server (`SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`) and empty Stripe keys.

**`npm run dev` can work on production data.** `scripts/dev.mjs` opens (or reuses) an SSH tunnel `127.0.0.1:15432 → server:5432` and then starts `next dev` without setting anything itself. `next dev` reads `.env.local` before `.env`, key by key. `web/.env` points `DATABASE_URL` at the tunnel and holds the real SMTP account and the live Stripe key; every key that `.env.local` does not set comes from there. Without `.env.local`, every booking, mail and change made that way is real. Use it only when you mean to work on production, and use `node scripts/local.mjs dev` otherwise.

---

## Infrastructure

| Component       | Details                                                                 |
| --------------- | ----------------------------------------------------------------------- |
| Web server      | nginx, `/etc/nginx/sites-available/platzeo`                             |
| TLS             | Let's Encrypt **multi-SAN** cert (HTTP-01): `platzeo.de`, `www.`, and one SAN per restaurant slug. No wildcard – DNS is at 1blu without an API. |
| Cert sync       | `platzeo-cert-sync.sh` (cron on the server) reads the restaurant slugs from the DB, re-issues the cert when the SAN list changed and reloads nginx. New restaurants get HTTPS on the next run. |
| Mail            | SMTP via Stalwart on `mail.rath.li:587` (STARTTLS) as `noreply@platzeo.de`. |
| Database        | PostgreSQL 18, docker container `platzeo-db`, port 5432, DB name `platzeo` |
| Process manager | systemd, template `platzeo@.service`, live instance `platzeo@$(cat /opt/platzeo/active-port)` (`journalctl -u 'platzeo@*'`) |

### Domains

| URL                           | Behaviour                         |
| ----------------------------- | --------------------------------- |
| `https://www.platzeo.de`      | Main app (login, admin, platform) |
| `https://<slug>.platzeo.de`   | Restaurant booking page           |
| `https://oauth.platzeo.de`    | OAuth pages and token endpoint (`nginx/oauth.platzeo.de.conf`) |
| `https://mcp.platzeo.de`      | MCP server for AI assistants; proxy.ts maps every path to `/api/mcp`. Needs its SAN in the cert: `platzeo-cert-sync.sh` must list `mcp.platzeo.de` next to `oauth.platzeo.de`. |
| `https://platzeo.de`          | 301 → `https://www.platzeo.de`    |
| `https://platzeo.rbm.systems` | 301 → `https://www.platzeo.de`    |
