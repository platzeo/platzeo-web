# Deployment Guide

## Server

- **Host:** the colo web VM `web.rath.li` (since 2026-09-19; address, user and key are at the top of `deploy.ps1`). It is shared with other services and also serves `platzeo.rbm.systems`.
- **SSH:** user `ubuntu`, key only, with `sudo`; the app directory belongs to the service user `platzeo` and is closed to everybody else.
- **App path:** `/opt/platzeo/web`
- **Process:** systemd unit `platzeo` (`/etc/systemd/system/platzeo.service`, user `platzeo`). No pm2.
- **Port:** `3600` on `localhost` (proxied by nginx, `/etc/nginx/sites-available/platzeo`)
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

What it does, in order:

1. **Local build** – `npm run build` in `web/` (= `next build --webpack`; the server has too little RAM to build, and Turbopack mis-bundles `sharp`). The `.next` artifact is shipped.
2. **rsync** `web/` → `/opt/platzeo/web/` with `--delete`, excluding `.git`, `node_modules`, `.next/cache`, `.next/dev`, `.env*`, the local-only folders and files (`dev/`, `tests/`, test reports and test configs) and `public/uploads`. The files arrive owned by `platzeo`. Anything on the server that is not excluded and not in the repo is wiped – add an exclude before introducing new on-disk state.
3. **`npm ci --omit=dev`** on the server, as user `platzeo` (lockfile-exact, production deps only).
4. **`scripts/run-migrations.sh`**, as user `platzeo` – applies pending SQL migrations (see below).
5. **`sudo systemctl restart platzeo`**. The unit sets `NODE_ENV=production` and `TZ=Europe/Berlin` and runs `next start --port 3600 --hostname localhost`. The host name must stay `localhost`: `proxy.ts` rewrites restaurant subdomains to it, and with any other bind name every `<slug>.platzeo.de` page answers 500. This is a plain restart, so expect a few seconds of 502 during a deploy.
6. **Health check** – polls `http://[::1]:3600/api/health` (`localhost` is IPv6 on the VM) (does a `select 1` through the app's DB pool) for up to 60 s and fails the deploy if it never turns green.

The deploy script never touches `/opt/platzeo/web/.env`.

---

## Database migrations

- Migrations are **hand-written SQL** in `web/drizzle/NNNN_name.sql`. Pick the next free number, write idempotent SQL (`IF NOT EXISTS`, `DO $$ … $$` guards) and keep it in sync with `lib/db/schema.ts`.
- `scripts/run-migrations.sh` runs each pending file with `psql --single-transaction -v ON_ERROR_STOP=1`, records it in the `_migrations` table as `drizzle:<file>` only after success, and aborts the run on the first failure.
- **Never** run `drizzle-kit generate`, `push` or `migrate` – the drizzle meta journal is frozen and `db:push` used to hang on interactive prompts over SSH. The `db:migrate` npm script deliberately exits 1.
- To apply migrations by hand: log in as in `deploy.ps1` and run `sudo -u platzeo bash /opt/platzeo/web/scripts/run-migrations.sh` (only `platzeo` can read `.env`).

## Seeding

The seed is for the local docker databases only. It truncates every application table, so `lib/db/seed/guard.ts` refuses any database that is not `platzeo_local`, `platzeo_test` or `platzeo_audit` on `127.0.0.1:54329`. There is no override: production, the SSH tunnel on port 15432 and every other host are refused, whatever is set.

Run it with `node scripts/local.mjs seed` (or `reset`, which drops the database, migrates from zero and seeds). That script sets `ALLOW_SEED=1` and the local `DATABASE_URL` itself. Do not run `npm run db:seed` directly: it reads `web/.env`, which points at production, and the guard then stops it.

The seeded users have fixed passwords that are meant for local use only. Nothing is generated or printed.

---

## Production environment

Stored at `/opt/platzeo/web/.env` on the server – hand-edited, never deployed, never committed. Keys (values live in the access vault):

```
DATABASE_URL=postgresql://platzeo:<pass>@localhost:5432/platzeo
PORT=3600
AUTH_SECRET=<secret>
AUTH_URL=https://www.platzeo.de
SMTP_HOST=mail.rath.li
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=noreply@platzeo.de
SMTP_FROM=noreply@platzeo.de
SMTP_PASS=<pass>
CRON_SECRET=<secret>
STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET / STRIPE_PRICE_* / STRIPE_PORTAL_CONFIGURATION
BILLING_ALERT_EMAIL=<address for failed webhook events and disputes>
LOYALTY_SHORT_HASH_SECRET, APPLE_WALLET_*, GOOGLE_WALLET_*
```

`.env`, `.env.local` and `.env.production` are git-ignored; `.env.example` documents the keys.

### Cron

Installed on 2026-10-09. The scheduled work of the app runs from `/etc/cron.d/platzeo-app` as the user `platzeo`. Each line calls one cron route through `/usr/local/bin/platzeo-cron.sh`, which reads `CRON_SECRET` from `/opt/platzeo/web/.env` and calls the app on the machine itself (`http://[::1]:3600`, with the host name `www.platzeo.de`), not through nginx. The two files are kept in the infrastructure repository (`nginx/platzeo-cron.sh`, `nginx/platzeo-app.cron`); a change there has to be copied to the server by hand.

| When (server time, UTC) | Route | What it does |
| --- | --- | --- |
| every minute | `events?job=push` | push notifications for the staff app, outgoing webhooks and their retries, mails to restaurants |
| every 15 minutes | `reminders` | reminder mails to guests, open requests, expired confirmations |
| hourly at :07 | `billing` | trial, payment and usage mails, due downgrades, pauses |
| 03:23 | `billing?job=nightly` | reconcile with Stripe, ledger check, pruning of the Stripe event log |
| 03:41 | `events?job=prune` | audit log, realtime events, push rows, webhook outbox and delivery log, rate-limit windows, used-up links, old sessions and tokens, guest retention |

Every job can run as often as you like; every mail goes out once. The log is `/var/log/platzeo-cron.log`: a run whose counters are all zero writes nothing, a run that did something writes its answer, a failed call writes the error.

The secret is accepted in the `Authorization` header only. A call with `?token=<secret>` gets 401; every cron route answers `{"error":"Unauthorized"}` to it. To call a job by hand: `sudo -u platzeo /usr/local/bin/platzeo-cron.sh "reminders"`.

The Stripe variables in the list above are not set on the server, so checkout is not configured.

## Local dev

Use the local docker stack. It never touches production:

```bash
cd web
node scripts/local.mjs up      # Postgres on 127.0.0.1:54329, Mailpit on 1025 / 8025
node scripts/local.mjs migrate
node scripts/local.mjs seed
node scripts/local.mjs dev     # next dev (webpack) on http://localhost:3000
```

`scripts/local.mjs` has the local database URL built in and does not read it from `.env`.

**`npm run dev` works on production data.** `scripts/dev.mjs` opens (or reuses) an SSH tunnel `127.0.0.1:15432 → server:5432` and then starts `next dev` with `web/.env`. It is `web/.env` (not `.env.local`) that points `DATABASE_URL` at `127.0.0.1:15432`, and it also holds the real SMTP account and the live Stripe key. Every booking, mail and change made that way is real. Use it only when you mean to work on production.

---

## Infrastructure

| Component       | Details                                                                 |
| --------------- | ----------------------------------------------------------------------- |
| Web server      | nginx, `/etc/nginx/sites-available/platzeo`                             |
| TLS             | Let's Encrypt **multi-SAN** cert (HTTP-01): `platzeo.de`, `www.`, and one SAN per restaurant slug. No wildcard – DNS is at 1blu without an API. |
| Cert sync       | `platzeo-cert-sync.sh` (cron on the server) reads the restaurant slugs from the DB, re-issues the cert when the SAN list changed and reloads nginx. New restaurants get HTTPS on the next run. |
| Mail            | SMTP via Stalwart on `mail.rath.li:587` (STARTTLS) as `noreply@platzeo.de`. |
| Database        | PostgreSQL 18, docker container `platzeo-db`, port 5432, DB name `platzeo` |
| Process manager | systemd, unit `platzeo` (`sudo systemctl restart platzeo`, `journalctl -u platzeo`) |

### Domains

| URL                           | Behaviour                         |
| ----------------------------- | --------------------------------- |
| `https://www.platzeo.de`      | Main app (login, admin, platform) |
| `https://<slug>.platzeo.de`   | Restaurant booking page           |
| `https://oauth.platzeo.de`    | OAuth pages and token endpoint (`nginx/oauth.platzeo.de.conf`) |
| `https://mcp.platzeo.de`      | MCP server for AI assistants; proxy.ts maps every path to `/api/mcp`. Needs its SAN in the cert: `platzeo-cert-sync.sh` must list `mcp.platzeo.de` next to `oauth.platzeo.de`. |
| `https://platzeo.de`          | 301 → `https://www.platzeo.de`    |
| `https://platzeo.rbm.systems` | 301 → `https://www.platzeo.de`    |
