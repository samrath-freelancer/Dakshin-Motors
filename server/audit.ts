import crypto from 'node:crypto';
import {db} from './db.ts';

export interface AuditEntry {
  actorId?: string | null;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}

export function writeAuditLog(entry: AuditEntry): void {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, actor_email, actor_role, action, entity_type, entity_id, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    entry.actorId || null,
    entry.actorEmail || '',
    entry.actorRole || '',
    entry.action,
    entry.entityType,
    entry.entityId || '',
    JSON.stringify(entry.details || {}),
    entry.ipAddress || '',
    now
  );
}

export function createNotification(opts: {
  userId?: string | null;
  audience: 'ADMIN' | 'BUYER';
  title: string;
  body: string;
  link?: string;
}): void {
  db.prepare(
    `INSERT INTO notifications (id, user_id, audience, title, body, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    crypto.randomUUID(),
    opts.userId || null,
    opts.audience,
    opts.title,
    opts.body,
    opts.link || '',
    new Date().toISOString()
  );
}
