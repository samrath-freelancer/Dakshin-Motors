import type {NextFunction, Request, Response} from 'express';
import {db} from './db.ts';
import {hashToken} from './security.ts';

export type UserRole = 'SUPER_ADMIN' | 'STAFF' | 'BUYER';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  emailVerified: boolean;
  mfaEnabled: boolean;
  sessionId: string;
  mfaVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

export function getClientIp(req: Request): string {
  // Rely on Express's trust-proxy-verified req.ip so attackers cannot spoof X-Forwarded-For to bypass rate limits
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function extractSessionToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req);
  if (cookies['dm_session']) {
    return cookies['dm_session'];
  }
  return null;
}

const ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 min idle for admin/staff
const BUYER_IDLE_TIMEOUT_MS = 24 * 60 * 60 * 1000; // 24h idle for buyers

export function resolveSession(req: Request): AuthUser | null {
  const token = extractSessionToken(req);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.id as session_id, s.user_id, s.mfa_verified, s.last_active_at, s.expires_at, s.revoked_at,
              u.email, u.name, u.role, u.email_verified, u.mfa_enabled, u.deleted_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        session_id: string;
        user_id: string;
        mfa_verified: number;
        last_active_at: string;
        expires_at: string;
        revoked_at: string | null;
        email: string;
        name: string;
        role: UserRole;
        email_verified: number;
        mfa_enabled: number;
        deleted_at: string | null;
      }
    | undefined;

  if (!row || row.revoked_at || row.deleted_at) return null;

  const now = Date.now();
  if (new Date(row.expires_at).getTime() <= now) {
    return null;
  }
  const idleLimit = row.role === 'BUYER' ? BUYER_IDLE_TIMEOUT_MS : ADMIN_IDLE_TIMEOUT_MS;
  if (now - new Date(row.last_active_at).getTime() > idleLimit) {
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ?`).run(new Date().toISOString(), row.session_id);
    return null;
  }

  db.prepare(`UPDATE sessions SET last_active_at = ? WHERE id = ?`).run(new Date().toISOString(), row.session_id);

  return {
    id: row.user_id,
    email: row.email,
    name: row.name,
    role: row.role,
    emailVerified: Boolean(row.email_verified),
    mfaEnabled: Boolean(row.mfa_enabled),
    sessionId: row.session_id,
    mfaVerified: Boolean(row.mfa_verified),
  };
}

export function attachAuth(req: Request, _res: Response, next: NextFunction): void {
  const user = resolveSession(req);
  if (user) {
    req.authUser = user;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({error: 'Authentication required'});
    return;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({error: 'Authentication required'});
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({error: 'Insufficient permissions for this action'});
      return;
    }
    if (req.authUser.role === 'SUPER_ADMIN' && (!req.authUser.mfaEnabled || !req.authUser.mfaVerified)) {
      res.status(403).json({error: 'Two-factor authentication setup and verification is required for Super Admin access.'});
      return;
    }
    next();
  };
}

export function verifyCsrf(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  // If authenticating via Bearer header, CSRF via ambient cookies does not apply;
  // if using cookies, require matching Origin or X-Requested-With header.
  const cookies = parseCookies(req);
  if (cookies['dm_session'] && !req.headers.authorization) {
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || '';
    const xrw = req.headers['x-requested-with'];
    if (origin) {
      try {
        const parsedOrigin = new URL(origin);
        if (host && parsedOrigin.host !== host) {
          res.status(403).json({error: 'Invalid request origin'});
          return;
        }
      } catch {
        res.status(403).json({error: 'Invalid request origin'});
        return;
      }
    } else if (!xrw) {
      res.status(403).json({error: 'Missing CSRF protection header'});
      return;
    }
  }
  next();
}
