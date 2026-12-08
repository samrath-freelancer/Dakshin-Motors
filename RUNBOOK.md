# Operations Runbook

## Database Backup & Restore

```bash
# PostgreSQL (Docker production)
docker compose exec postgres pg_dump -U postgres -Fc dakshin_motors | openssl enc -aes-256-cbc -salt -pbkdf2 -out backup_$(date +%F).dump.enc

# Restore
openssl enc -d -aes-256-cbc -pbkdf2 -in backup_YYYY-MM-DD.dump.enc | docker compose exec -T postgres pg_restore -U postgres -d dakshin_motors --clean
```

## Secret Rotation

1. Generate new 32-byte hex keys: `openssl rand -hex 32`.
2. Update `SESSION_SECRET` (invalidates existing sessions gracefully) and `ADMIN_PASSCODE` in production environment secrets.
3. Restart application containers (`docker compose up -d app`).

## Incident Response

1. Revoke all active admin/staff sessions via **Account → Log out everywhere** or `UPDATE sessions SET revoked_at = NOW()`.
2. Inspect `audit_logs` via **Dealer Console → Staff & Audit** for anomalous logins, exports, or role changes.
3. Rotate compromised credentials and notify affected users and the DPDP Grievance Officer if personal data was exposed.
