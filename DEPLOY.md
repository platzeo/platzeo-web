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

One command from the repo root (`platzeo/`):

```powershell
.\deploy.ps1
```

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

`npm run db:seed` refuses to run unless `ALLOW_SEED=1` is set, and additionally requires `ALLOW_SEED_PROD=1` when `DATABASE_URL` points at the prod tunnel (`127.0.0.1:15432`) or the server IP. It generates random passwords for the seeded users and prints them once.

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

Reservation reminders are triggered every 15 minutes from the server's root crontab:

```
*/15 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://platzeo.de/api/cron/reminders
```

(`CRON_SECRET` must be defined in the crontab environment or inlined.)

The secret is accepted in the `Authorization` header only. A line that still
calls `.../api/cron/reminders?token=<secret>` gets 401 and has to be replaced
by the one above; every cron route answers `{"error":"Unauthorized"}` to it.

Billing jobs (trial, payment and usage mails, due downgrades; nightly reconcile with Stripe, ledger check, pruning of the Stripe event log):

```
7 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://platzeo.de/api/cron/billing
23 3 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "https://platzeo.de/api/cron/billing?job=nightly"
```

Both can run as often as you like; every mail goes out once.

Outboxes and retention (push notifications for the staff app, retries of customer webhooks; nightly: audit log, realtime events, push rows, webhook outbox and delivery log, rate-limit windows, loyalty idempotency keys):

```
* * * * * curl -fsS -m 55 -H "Authorization: Bearer $CRON_SECRET" https://platzeo.de/api/cron/events
41 3 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "https://platzeo.de/api/cron/events?job=prune"
```

The first line is what sends a webhook retry after a restart; without it a failed webhook is only retried while the process that sent it is still running. Without the second line the tables `rate_limits`, `loyalty_idempotency_keys`, `webhook_outbox` and `webhook_deliveries` only grow.

---

## Local dev (prod DB via SSH tunnel)

```bash
cd web && npm run dev
```

`scripts/dev.mjs` opens (or reuses) an SSH tunnel `127.0.0.1:15432 → server:5432` and then starts `next dev`. `web/.env.local` points `DATABASE_URL` at `127.0.0.1:15432`. Treat that as **production data**.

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
| `https://platzeo.de`          | 301 → `https://www.platzeo.de`    |
| `https://platzeo.rbm.systems` | 301 → `https://www.platzeo.de`    |
