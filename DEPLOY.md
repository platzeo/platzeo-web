# Deployment Guide

## Server

- **Host:** `195.90.220.171`
- **SSH key:** `~/.ssh/id_rath`
- **App path:** `/opt/platzeo/web`
- **PM2 process:** `platzeo` (id 26)
- **Port:** `3600` (proxied by nginx)

---

## Deploy

Run all commands from t he repo root (`restaurant/`).

### 1. Package source files

```bash
cd /path/to/restaurant

tar --exclude='web/node_modules' \
    --exclude='web/.next' \
    --exclude='web/.env.local' \
    --exclude='web/.git' \
    -czf /tmp/platzeo-deploy.tar.gz web/
```

### 2. Upload to server

```bash
scp -i ~/.ssh/id_rath /tmp/platzeo-deploy.tar.gz root@195.90.220.171:/tmp/
```

### 3. Extract and sync on server

```bash
ssh -i ~/.ssh/id_rath root@195.90.220.171 "
  rm -rf /tmp/web
  cd /tmp && tar -xzf platzeo-deploy.tar.gz
  rm -f /opt/platzeo/web/middleware.ts
  rsync -a --exclude='.env' --exclude='.env.local' --exclude='.env.production' \
    /tmp/web/ /opt/platzeo/web/
  rm -f /opt/platzeo/web/middleware.ts
"
```

> **Why `rm -f middleware.ts` twice?** Next.js 16 uses `proxy.ts` instead of `middleware.ts`.
> If the old file lingers, the build fails. The double removal covers both before and after rsync.

### 4. Install dependencies (if package.json changed)

```bash
ssh -i ~/.ssh/id_rath root@195.90.220.171 "cd /opt/platzeo/web && npm install"
```

### 5. Sync DB schema (if schema.ts changed)

```bash
ssh -i ~/.ssh/id_rath root@195.90.220.171 "cd /opt/platzeo/web && npm run db:push"
```

### 6. Build

```bash
ssh -i ~/.ssh/id_rath root@195.90.220.171 "cd /opt/platzeo/web && npm run build"
```

### 7. Restart

```bash
ssh -i ~/.ssh/id_rath root@195.90.220.171 "pm2 restart platzeo"
```

---

## Production environment

Stored at `/opt/platzeo/web/.env` on the server. **Never commit or overwrite this file.**

```
DATABASE_URL=postgresql://platzeo:<pass>@localhost:5432/platzeo
PORT=3600
AUTH_SECRET=<secret>
AUTH_URL=https://www.platzeo.de
SMTP_HOST=mail.rbm.systems
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=platzeo
SMTP_FROM=platzeo@rbm.systems
SMTP_PASS=<pass>
```

---

## Local dev (using prod DB via SSH tunnel)

```bash
# Terminal 1 - keep the tunnel open
ssh -i ~/.ssh/id_rath -N -L 5433:localhost:5432 root@195.90.220.171

# Terminal 2 - start dev server
cd web && npm run dev
```

`web/.env.local` points to `localhost:5433`, which tunnels to the production PostgreSQL.

---

## Infrastructure

| Component       | Details                                                                      |
| --------------- | ---------------------------------------------------------------------------- |
| Web server      | nginx 1.18, `/etc/nginx/sites-available/platzeo`                             |
| SSL cert        | Let's Encrypt wildcard `*.platzeo.de` + `platzeo.de`, expires **2026-07-12** |
| Database        | PostgreSQL 18, port 5432, DB name `platzeo`                                  |
| Process manager | PM2, process name `platzeo`, id 26                                           |

### Domains

| URL                           | Behaviour                         |
| ----------------------------- | --------------------------------- |
| `https://www.platzeo.de`      | Main app (login, admin, platform) |
| `https://<slug>.platzeo.de`   | Restaurant booking page           |
| `https://platzeo.de`          | 301 → `https://www.platzeo.de`    |
| `https://platzeo.rbm.systems` | 301 → `https://www.platzeo.de`    |

### SSL renewal

The wildcard cert was issued with a **manual DNS-01 challenge** (no API). It expires 2026-07-12.
To renew, run certbot again ~2 weeks before expiry:

```bash
ssh -i ~/.ssh/id_rath root@195.90.220.171
certbot certonly --manual --preferred-challenges dns -d '*.platzeo.de' -d 'platzeo.de'
```

Add the `_acme-challenge.platzeo.de` TXT record shown, wait for propagation, then continue.
After renewal, reload nginx: `nginx -s reload`.
