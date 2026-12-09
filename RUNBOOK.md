# Operations Runbook

## Database Backup & Restore

The running server persists to an embedded SQLite file (`storage/dakshin.db`) using
Node's built-in `node:sqlite`. Back up the whole `storage` directory so that the
database, uploaded originals and generated videos stay consistent.

```bash
# Stop writes, then archive + encrypt the storage directory (Linux / VPS)
docker compose stop app
tar -czf - storage | openssl enc -aes-256-cbc -salt -pbkdf2 -out backup_$(date +%F).tar.gz.enc
docker compose start app

# Restore
docker compose stop app
openssl enc -d -aes-256-cbc -pbkdf2 -in backup_YYYY-MM-DD.tar.gz.enc | tar -xzf - -C /app
docker compose start app
```

> On Render's free plan the filesystem is **ephemeral**: `storage/` is wiped on
> every deploy/restart. Attach a persistent disk mounted at `/app/storage`
> (paid plan) before relying on this backup procedure.

## Secret Rotation

1. Generate new 32-byte hex keys: `openssl rand -hex 32`.
2. Update `SESSION_SECRET` and `FIELD_ENCRYPTION_KEY` in the production environment secrets.
   `SESSION_SECRET` invalidates existing sessions gracefully. Rotating
   `FIELD_ENCRYPTION_KEY` makes previously encrypted PII unreadable — re-encrypt or
   plan a migration window first.
3. Change the bootstrap/seed admin password (`SEED_ADMIN_PASSWORD`) and rotate it in-app.
4. Restart the service (`docker compose up -d app`, or redeploy on Render).

## Incident Response

1. Revoke all active admin/staff sessions via **Account → Log out everywhere**, or run:
   `sqlite3 storage/dakshin.db "UPDATE sessions SET revoked_at = datetime('now') WHERE revoked_at IS NULL;"`
2. Inspect `audit_logs` via **Dealer Console → Staff & Audit** for anomalous logins, exports, or role changes.
3. Rotate compromised credentials and notify affected users and the DPDP Grievance Officer if personal data was exposed.

## Deployment Health

- `GET /api/health` must return `200 {"status":"ok"}` within a second of container start.
- If Render reports `502`:
  1. Check build logs — `npm ci` must succeed and the Docker base image must be `node:24-alpine`.
  2. Check runtime logs for `spawn ffmpeg ENOENT`, `node:sqlite` errors, or `Unknown file extension ".ts"`.
  3. Confirm the service is bound to `$PORT` (default `3000`) and `NODE_ENV=production`.
- The server seeds demo data in the background; `/api/v1/*` waits for that pass briefly, `/api/health` never does.
