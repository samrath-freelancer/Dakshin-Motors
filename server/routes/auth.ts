import crypto from 'node:crypto';
import type {Request, Response} from 'express';
import {Router} from 'express';
import {z} from 'zod';
import {writeAuditLog} from '../audit.ts';
import {getClientIp, requireAuth, requireRole} from '../authMiddleware.ts';
import {db} from '../db.ts';
import {env} from '../env.ts';
import {sendPasswordResetEmail, sendVerificationOtpEmail} from '../mailer.ts';
import {
  checkBreachedPassword,
  checkRateLimit,
  clearAuthFailures,
  constantTimeCompare,
  decryptField,
  encryptField,
  generateBackupCodes,
  generateOpaqueToken,
  generateSixDigitOtp,
  generateTotpQrDataUrl,
  generateTotpSecret,
  hashPassword,
  hashToken,
  isAuthLocked,
  maskPhone,
  recordAuthFailure,
  sanitizePlainText,
  verifyPassword,
  verifyTotpCode,
} from '../security.ts';

export const authRouter = Router();

function setSessionCookie(req: Request, res: Response, rawToken: string, maxAgeMs: number): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `dm_session=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = ['dm_session=', 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function createSessionForUser(req: Request, res: Response, user: {id: string; role: string}, mfaVerified: boolean) {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const maxAgeMs = user.role === 'BUYER' ? 7 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  const expiresAt = new Date(now.getTime() + maxAgeMs).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, ip_address, mfa_verified, last_active_at, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    sessionId,
    user.id,
    tokenHash,
    sanitizePlainText(String(req.headers['user-agent'] || ''), 240),
    getClientIp(req),
    mfaVerified ? 1 : 0,
    now.toISOString(),
    expiresAt,
    now.toISOString()
  );

  setSessionCookie(req, res, rawToken, maxAgeMs);
  return {rawToken, sessionId, expiresAt};
}

// ---------------------------------------------------------------------------
// Auth status & first-run admin bootstrap check
// ---------------------------------------------------------------------------
authRouter.get('/status', (req, res) => {
  const adminCount = (
    db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'SUPER_ADMIN' AND deleted_at IS NULL`).get() as {c: number}
  ).c;
  const needsAdminBootstrap = adminCount === 0;

  if (!req.authUser) {
    res.json({
      authenticated: false,
      needsAdminBootstrap,
      requiresSetupToken: Boolean(env.ADMIN_SETUP_TOKEN),
      user: null,
    });
    return;
  }

  const row = db
    .prepare(`SELECT phone_enc, phone_verified, created_at FROM users WHERE id = ?`)
    .get(req.authUser.id) as {phone_enc: string; phone_verified: number; created_at: string} | undefined;
  const decPhone = row?.phone_enc ? decryptField(row.phone_enc) : '';

  res.json({
    authenticated: true,
    needsAdminBootstrap,
    requiresSetupToken: Boolean(env.ADMIN_SETUP_TOKEN),
    user: {
      id: req.authUser.id,
      email: req.authUser.email,
      name: req.authUser.name,
      role: req.authUser.role,
      emailVerified: req.authUser.emailVerified,
      phoneVerified: Boolean(row?.phone_verified),
      phoneMasked: decPhone ? maskPhone(decPhone) : '',
      mfaEnabled: req.authUser.mfaEnabled,
      mfaVerified: req.authUser.mfaVerified,
      createdAt: row?.created_at || '',
    },
  });
});

// ---------------------------------------------------------------------------
// First-Run Super Admin Claim / Bootstrap (locks automatically once claimed)
// ---------------------------------------------------------------------------
const bootstrapSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  password: z.string().min(12, 'Password must be at least 12 characters').max(128),
  phone: z.string().min(8).max(20).optional().default('+91 98450 24680'),
  setupToken: z.string().optional().default(''),
});

authRouter.post('/bootstrap-admin', async (req, res) => {
  const ip = getClientIp(req);
  const rl = checkRateLimit(`bootstrap:${ip}`, 5, 15 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: 'Too many attempts. Please try again later.'});
    return;
  }

  const adminCount = (
    db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'SUPER_ADMIN' AND deleted_at IS NULL`).get() as {c: number}
  ).c;
  if (adminCount > 0) {
    res.status(403).json({error: 'Admin account has already been configured.'});
    return;
  }

  const parsed = bootstrapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid input'});
    return;
  }

  if (env.ADMIN_SETUP_TOKEN && !constantTimeCompare(parsed.data.setupToken, env.ADMIN_SETUP_TOKEN)) {
    writeAuditLog({action: 'ADMIN_BOOTSTRAP_DENIED', entityType: 'Auth', ipAddress: ip});
    res.status(403).json({error: 'Valid Admin Setup Token is required to claim the initial Super Admin account.'});
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const breached = await checkBreachedPassword(parsed.data.password);
  if (breached.breached) {
    res.status(400).json({error: 'This password appears in public data breaches. Choose a unique password.'});
    return;
  }

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(parsed.data.password);

  // Prepare mandatory TOTP MFA secret; session stays mfaVerified=false until /mfa/verify succeeds
  const totpSecret = generateTotpSecret();
  const backupCodes = generateBackupCodes(8);

  db.prepare(
    `INSERT INTO users (id, email, name, phone_enc, role, password_hash, email_verified, phone_verified, mfa_enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'SUPER_ADMIN', ?, 1, 1, 0, ?, ?)`
  ).run(userId, email, sanitizePlainText(parsed.data.name, 80), encryptField(parsed.data.phone), passwordHash, now, now);

  db.prepare(`INSERT INTO mfa_secrets (user_id, secret_enc, verified, created_at) VALUES (?, ?, 0, ?)`).run(
    userId,
    encryptField(totpSecret),
    now
  );

  for (const code of backupCodes) {
    db.prepare(`INSERT INTO backup_codes (id, user_id, code_hash) VALUES (?, ?, ?)`).run(
      crypto.randomUUID(),
      userId,
      hashToken(code)
    );
  }

  const session = createSessionForUser(req, res, {id: userId, role: 'SUPER_ADMIN'}, false);
  const qrDataUrl = await generateTotpQrDataUrl(email, totpSecret);

  writeAuditLog({
    actorId: userId,
    actorEmail: email,
    actorRole: 'SUPER_ADMIN',
    action: 'ADMIN_BOOTSTRAPPED',
    entityType: 'User',
    entityId: userId,
    ipAddress: ip,
  });

  res.status(201).json({
    token: session.rawToken,
    user: {id: userId, email, name: parsed.data.name, role: 'SUPER_ADMIN', emailVerified: true, mfaEnabled: false},
    mfaEnrollment: {secret: totpSecret, qrDataUrl, backupCodes},
  });
});

// ---------------------------------------------------------------------------
// Buyer Registration + Email Verification + DPDP Consent Recording
// ---------------------------------------------------------------------------
const registerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  phone: z.string().min(8).max(20),
  password: z.string().min(12, 'Password must be at least 12 characters').max(128),
  dpdpConsent: z.literal(true, {message: 'DPDP privacy consent is required to create an account'}),
  honeypot: z.string().max(0).optional(),
});

authRouter.post('/register', async (req, res) => {
  const ip = getClientIp(req);
  const rl = checkRateLimit(`register:${ip}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: 'Rate limit exceeded. Please try again later.'});
    return;
  }

  if (req.body?.honeypot) {
    res.status(400).json({error: 'Invalid submission'});
    return;
  }

  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Validation error'});
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
  if (existing) {
    // Generic message preventing user enumeration
    res.status(400).json({error: 'Unable to complete registration with these details. Try signing in or resetting your password.'});
    return;
  }

  const breached = await checkBreachedPassword(parsed.data.password);
  if (breached.breached) {
    res.status(400).json({error: 'This password appeared in a known data breach. Please choose a stronger passphrase.'});
    return;
  }

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(parsed.data.password);

  db.prepare(
    `INSERT INTO users (id, email, name, phone_enc, role, password_hash, email_verified, phone_verified, mfa_enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'BUYER', ?, 0, 0, 0, ?, ?)`
  ).run(
    userId,
    email,
    sanitizePlainText(parsed.data.name, 80),
    encryptField(sanitizePlainText(parsed.data.phone, 20)),
    passwordHash,
    now,
    now
  );

  // Record explicit DPDP consent
  db.prepare(
    `INSERT INTO consent_records (id, user_id, purpose, granted, ip_address, created_at)
     VALUES (?, ?, 'ACCOUNT_AND_ENQUIRY_PROCESSING', 1, ?, ?)`
  ).run(crypto.randomUUID(), userId, ip, now);

  // Create 6-digit single-use email verification OTP (5 min expiry)
  const otp = generateSixDigitOtp();
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO verification_tokens (id, user_id, type, token_hash, target, expires_at, created_at)
     VALUES (?, ?, 'EMAIL_VERIFY', ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), userId, hashToken(otp), email, expiresAt, now);

  const session = createSessionForUser(req, res, {id: userId, role: 'BUYER'}, false);

  writeAuditLog({
    actorId: userId,
    actorEmail: email,
    actorRole: 'BUYER',
    action: 'BUYER_REGISTERED',
    entityType: 'User',
    entityId: userId,
    ipAddress: ip,
  });

  // In production Resend delivers the OTP; devPreviewOtp is NEVER exposed in production
  const dealerRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_profile'`).get() as
    | {value_json: string}
    | undefined;
  const businessName = dealerRow ? JSON.parse(dealerRow.value_json).businessName || 'Dakshin Motors' : 'Dakshin Motors';
  const mailResult = await sendVerificationOtpEmail(email, parsed.data.name, otp, businessName);
  const canPreviewOtp = env.NODE_ENV !== 'production' && !mailResult.sent;
  res.status(201).json({
    token: session.rawToken,
    user: {id: userId, email, name: parsed.data.name, role: 'BUYER', emailVerified: false, mfaEnabled: false},
    verificationRequired: true,
    ...(canPreviewOtp ? {devPreviewOtp: otp} : {}),
  });
});

// ---------------------------------------------------------------------------
// Login (Email + Password + Optional/Mandatory TOTP MFA + Progressive Lockout)
// ---------------------------------------------------------------------------
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128),
  totpCode: z.string().optional(),
  backupCode: z.string().optional(),
  humanCheckAnswer: z.number().optional(),
  humanCheckExpected: z.number().optional(),
});

authRouter.post('/login', async (req, res) => {
  const ip = getClientIp(req);
  const ipLimit = checkRateLimit(`login-ip:${ip}`, 20, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    res.status(429).json({error: `Too many login attempts. Retry in ${ipLimit.retryAfterSec}s.`});
    return;
  }

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: 'Invalid email or password'});
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const acctLock = isAuthLocked(`${ip}:${email}`);
  if (acctLock.locked) {
    res.status(429).json({error: `Account temporarily locked due to repeated failures. Retry in ${Math.ceil(acctLock.retryAfterSec / 60)} min.`});
    return;
  }

  const user = db
    .prepare(`SELECT id, email, name, role, password_hash, email_verified, mfa_enabled, deleted_at FROM users WHERE email = ?`)
    .get(email) as
    | {
        id: string;
        email: string;
        name: string;
        role: 'SUPER_ADMIN' | 'STAFF' | 'BUYER';
        password_hash: string;
        email_verified: number;
        mfa_enabled: number;
        deleted_at: string | null;
      }
    | undefined;

  if (!user || user.deleted_at) {
    const fail = recordAuthFailure(`${ip}:${email}`);
    await new Promise((r) => setTimeout(r, fail.delayMs));
    writeAuditLog({actorEmail: email, action: 'LOGIN_FAILED', entityType: 'Auth', ipAddress: ip});
    res.status(401).json({error: 'Invalid email or password'});
    return;
  }

  const valid = await verifyPassword(parsed.data.password, user.password_hash);
  if (!valid) {
    const fail = recordAuthFailure(`${ip}:${email}`);
    await new Promise((r) => setTimeout(r, fail.delayMs));
    writeAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'LOGIN_FAILED',
      entityType: 'Auth',
      details: {locked: fail.locked},
      ipAddress: ip,
    });
    res.status(401).json({error: 'Invalid email or password'});
    return;
  }

  // Check MFA if enabled
  let mfaVerified = !user.mfa_enabled;
  if (user.mfa_enabled) {
    const mfaRow = db.prepare(`SELECT secret_enc FROM mfa_secrets WHERE user_id = ? AND verified = 1`).get(user.id) as
      | {secret_enc: string}
      | undefined;

    if (parsed.data.totpCode && mfaRow) {
      const secret = decryptField(mfaRow.secret_enc);
      if (verifyTotpCode(secret, parsed.data.totpCode)) {
        mfaVerified = true;
      }
    } else if (parsed.data.backupCode) {
      const codeHash = hashToken(parsed.data.backupCode.trim().toUpperCase());
      const bc = db
        .prepare(`SELECT id FROM backup_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL`)
        .get(user.id, codeHash) as {id: string} | undefined;
      if (bc) {
        db.prepare(`UPDATE backup_codes SET used_at = ? WHERE id = ?`).run(new Date().toISOString(), bc.id);
        mfaVerified = true;
      }
    }

    if (!mfaVerified) {
      res.status(200).json({
        mfaRequired: true,
        message: 'Enter your 6-digit authenticator code or a backup code.',
      });
      return;
    }
  }

  clearAuthFailures(`${ip}:${email}`);
  const session = createSessionForUser(req, res, {id: user.id, role: user.role}, mfaVerified);

  writeAuditLog({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    action: 'LOGIN_SUCCESS',
    entityType: 'Auth',
    ipAddress: ip,
  });

  res.json({
    token: session.rawToken,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      emailVerified: Boolean(user.email_verified),
      mfaEnabled: Boolean(user.mfa_enabled),
    },
  });
});

// ---------------------------------------------------------------------------
// Email Verification OTP (Resend + Verify)
// ---------------------------------------------------------------------------
authRouter.post('/verify-email/send', requireAuth, async (req, res) => {
  const rl = checkRateLimit(`otp-send:${req.authUser!.id}`, 3, 5 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: `Wait ${rl.retryAfterSec}s before requesting another code.`});
    return;
  }

  const otp = generateSixDigitOtp();
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO verification_tokens (id, user_id, type, token_hash, target, expires_at, created_at)
     VALUES (?, ?, 'EMAIL_VERIFY', ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), req.authUser!.id, hashToken(otp), req.authUser!.email, expiresAt, now);

  const dealerRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_profile'`).get() as
    | {value_json: string}
    | undefined;
  const businessName = dealerRow ? JSON.parse(dealerRow.value_json).businessName || 'Dakshin Motors' : 'Dakshin Motors';
  const mailResult = await sendVerificationOtpEmail(req.authUser!.email, req.authUser!.name, otp, businessName);
  const canPreviewOtp = env.NODE_ENV !== 'production' && !mailResult.sent;
  res.json({
    sent: true,
    ...(canPreviewOtp ? {devPreviewOtp: otp} : {}),
  });
});

authRouter.post('/verify-email/confirm', requireAuth, (req, res) => {
  const rl = checkRateLimit(`otp-confirm:${req.authUser!.id}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: `Too many verification attempts. Retry in ${rl.retryAfterSec}s.`});
    return;
  }
  const code = String(req.body?.code || '').trim();
  if (!/^\d{6}$/.test(code)) {
    res.status(400).json({error: 'Enter the 6-digit verification code'});
    return;
  }

  const row = db
    .prepare(
      `SELECT id, expires_at FROM verification_tokens
       WHERE user_id = ? AND type = 'EMAIL_VERIFY' AND token_hash = ? AND used_at IS NULL
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(req.authUser!.id, hashToken(code)) as {id: string; expires_at: string} | undefined;

  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    res.status(400).json({error: 'Invalid or expired verification code'});
    return;
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE verification_tokens SET used_at = ? WHERE id = ?`).run(now, row.id);
  db.prepare(`UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?`).run(now, req.authUser!.id);

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'EMAIL_VERIFIED',
    entityType: 'User',
    entityId: req.authUser!.id,
    ipAddress: getClientIp(req),
  });

  res.json({emailVerified: true});
});

// ---------------------------------------------------------------------------
// Password Reset (Single-use hashed token, 30 min expiry, revokes all sessions)
// ---------------------------------------------------------------------------
authRouter.post('/password-reset/request', async (req, res) => {
  const ip = getClientIp(req);
  const rl = checkRateLimit(`pwreset:${ip}`, 5, 15 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: 'Too many requests. Try again later.'});
    return;
  }
  const email = String(req.body?.email || '').trim().toLowerCase();
  const user = db.prepare(`SELECT id, email FROM users WHERE email = ? AND deleted_at IS NULL`).get(email) as
    | {id: string; email: string}
    | undefined;

  let devPreviewToken: string | undefined;
  if (user) {
    const rawToken = generateOpaqueToken(24);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    db.prepare(
      `INSERT INTO verification_tokens (id, user_id, type, token_hash, target, expires_at, created_at)
       VALUES (?, ?, 'PASSWORD_RESET', ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), user.id, hashToken(rawToken), user.email, expiresAt, now);

    const dealerRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_profile'`).get() as
      | {value_json: string}
      | undefined;
    const businessName = dealerRow ? JSON.parse(dealerRow.value_json).businessName || 'Dakshin Motors' : 'Dakshin Motors';
    const mailResult = await sendPasswordResetEmail(user.email, rawToken, businessName);

    if (env.NODE_ENV !== 'production' && !mailResult.sent) {
      devPreviewToken = rawToken;
    }
    writeAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'Auth',
      ipAddress: ip,
    });
  }

  // Always respond identically to avoid user enumeration
  res.json({
    ok: true,
    message: 'If an account matches that email, a reset link or token has been sent.',
    ...(devPreviewToken ? {devPreviewToken} : {}),
  });
});

authRouter.post('/password-reset/confirm', async (req, res) => {
  const ip = getClientIp(req);
  const rl = checkRateLimit(`pwconfirm:${ip}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: 'Too many attempts. Try again later.'});
    return;
  }
  const token = String(req.body?.token || '').trim();
  const newPassword = String(req.body?.newPassword || '');
  if (!token || newPassword.length < 12) {
    res.status(400).json({error: 'Valid reset token and a password of at least 12 characters are required.'});
    return;
  }

  const breached = await checkBreachedPassword(newPassword);
  if (breached.breached) {
    res.status(400).json({error: 'Password appeared in known breaches. Choose a stronger password.'});
    return;
  }

  const row = db
    .prepare(
      `SELECT id, user_id, expires_at FROM verification_tokens
       WHERE type = 'PASSWORD_RESET' AND token_hash = ? AND used_at IS NULL
       LIMIT 1`
    )
    .get(hashToken(token)) as {id: string; user_id: string; expires_at: string} | undefined;

  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    res.status(400).json({error: 'Invalid or expired reset token'});
    return;
  }

  const now = new Date().toISOString();
  const passwordHash = await hashPassword(newPassword);
  db.prepare(`UPDATE verification_tokens SET used_at = ? WHERE id = ?`).run(now, row.id);
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(passwordHash, now, row.user_id);
  // Invalidate ALL active sessions after password reset
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(now, row.user_id);

  writeAuditLog({
    actorId: row.user_id,
    action: 'PASSWORD_RESET_COMPLETED',
    entityType: 'Auth',
    ipAddress: getClientIp(req),
  });

  res.json({ok: true});
});

// ---------------------------------------------------------------------------
// Authenticated Password Change (Profile Page)
// ---------------------------------------------------------------------------
authRouter.post('/change-password', requireAuth, async (req, res) => {
  const rl = checkRateLimit(`pwchange:${req.authUser!.id}`, 8, 15 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: `Too many password change attempts. Retry in ${rl.retryAfterSec}s.`});
    return;
  }

  const schema = z.object({
    currentPassword: z.string().min(1, 'Current password is required').max(128),
    newPassword: z.string().min(12, 'New password must be at least 12 characters').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid password payload'});
    return;
  }

  const row = db
    .prepare(`SELECT password_hash FROM users WHERE id = ? AND deleted_at IS NULL`)
    .get(req.authUser!.id) as {password_hash: string} | undefined;
  if (!row) {
    res.status(404).json({error: 'Account not found'});
    return;
  }

  const validCurrent = await verifyPassword(parsed.data.currentPassword, row.password_hash);
  if (!validCurrent) {
    res.status(400).json({error: 'Current password is incorrect'});
    return;
  }
  if (parsed.data.currentPassword === parsed.data.newPassword) {
    res.status(400).json({error: 'New password must be different from your current password'});
    return;
  }

  const breached = await checkBreachedPassword(parsed.data.newPassword);
  if (breached.breached) {
    res.status(400).json({error: 'This password appeared in public data breaches. Choose a unique passphrase.'});
    return;
  }

  const now = new Date().toISOString();
  const nextHash = await hashPassword(parsed.data.newPassword);
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(nextHash, now, req.authUser!.id);
  // Revoke other sessions while keeping current session active
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL`).run(
    now,
    req.authUser!.id,
    req.authUser!.sessionId
  );

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'PASSWORD_CHANGED',
    entityType: 'Auth',
    ipAddress: getClientIp(req),
  });

  res.json({ok: true});
});

// ---------------------------------------------------------------------------
// TOTP MFA Setup & Verification (Staff & Super Admin only)
// ---------------------------------------------------------------------------
authRouter.post('/mfa/setup', requireRole('SUPER_ADMIN', 'STAFF'), async (req, res) => {
  const rl = checkRateLimit(`mfa-setup:${req.authUser!.id}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: `Too many MFA setup attempts. Retry in ${rl.retryAfterSec}s.`});
    return;
  }
  const secret = generateTotpSecret();
  const backupCodes = generateBackupCodes(8);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO mfa_secrets (user_id, secret_enc, verified, created_at)
     VALUES (?, ?, 0, ?)
     ON CONFLICT(user_id) DO UPDATE SET secret_enc = excluded.secret_enc, verified = 0, created_at = excluded.created_at`
  ).run(req.authUser!.id, encryptField(secret), now);

  db.prepare(`DELETE FROM backup_codes WHERE user_id = ?`).run(req.authUser!.id);
  for (const code of backupCodes) {
    db.prepare(`INSERT INTO backup_codes (id, user_id, code_hash) VALUES (?, ?, ?)`).run(
      crypto.randomUUID(),
      req.authUser!.id,
      hashToken(code)
    );
  }

  const qrDataUrl = await generateTotpQrDataUrl(req.authUser!.email, secret);
  res.json({secret, qrDataUrl, backupCodes});
});

authRouter.post('/mfa/verify', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const rl = checkRateLimit(`mfa-verify:${req.authUser!.id}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: `Too many 2FA verification attempts. Retry in ${rl.retryAfterSec}s.`});
    return;
  }
  const code = String(req.body?.code || '').trim();
  const row = db.prepare(`SELECT secret_enc FROM mfa_secrets WHERE user_id = ?`).get(req.authUser!.id) as
    | {secret_enc: string}
    | undefined;
  if (!row) {
    res.status(400).json({error: 'MFA setup not started'});
    return;
  }
  const secret = decryptField(row.secret_enc);
  if (!verifyTotpCode(secret, code)) {
    res.status(400).json({error: 'Invalid 6-digit authenticator code'});
    return;
  }

  db.prepare(`UPDATE mfa_secrets SET verified = 1 WHERE user_id = ?`).run(req.authUser!.id);
  db.prepare(`UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    req.authUser!.id
  );
  db.prepare(`UPDATE sessions SET mfa_verified = 1 WHERE id = ?`).run(req.authUser!.sessionId);

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'MFA_ENABLED',
    entityType: 'User',
    entityId: req.authUser!.id,
    ipAddress: getClientIp(req),
  });

  res.json({mfaEnabled: true});
});

// ---------------------------------------------------------------------------
// Sessions Management (List, Logout Current, Logout Everywhere)
// ---------------------------------------------------------------------------
authRouter.get('/sessions', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT id, user_agent, ip_address, last_active_at, expires_at, created_at
       FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL
       ORDER BY last_active_at DESC`
    )
    .all(req.authUser!.id) as Array<{
    id: string;
    user_agent: string;
    ip_address: string;
    last_active_at: string;
    expires_at: string;
    created_at: string;
  }>;

  res.json({
    sessions: rows.map((r) => ({
      id: r.id,
      userAgent: r.user_agent,
      ipAddress: r.ip_address,
      lastActiveAt: r.last_active_at,
      expiresAt: r.expires_at,
      isCurrent: r.id === req.authUser!.sessionId,
    })),
  });
});

authRouter.post('/logout', (req, res) => {
  if (req.authUser) {
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      req.authUser.sessionId
    );
    writeAuditLog({
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      actorRole: req.authUser.role,
      action: 'LOGOUT',
      entityType: 'Auth',
      ipAddress: getClientIp(req),
    });
  }
  clearSessionCookie(req, res);
  res.json({ok: true});
});

authRouter.post('/logout-all', requireAuth, (req, res) => {
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(
    new Date().toISOString(),
    req.authUser!.id
  );
  clearSessionCookie(req, res);
  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'LOGOUT_ALL_SESSIONS',
    entityType: 'Auth',
    ipAddress: getClientIp(req),
  });
  res.json({ok: true});
});

// ---------------------------------------------------------------------------
// Staff Management (SUPER_ADMIN only)
// ---------------------------------------------------------------------------
authRouter.get('/staff', requireRole('SUPER_ADMIN'), (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, email, name, role, email_verified, mfa_enabled, created_at
       FROM users
       WHERE role IN ('SUPER_ADMIN', 'STAFF') AND deleted_at IS NULL
       ORDER BY created_at DESC`
    )
    .all();
  res.json({staff: rows});
});

authRouter.post('/staff', requireRole('SUPER_ADMIN'), async (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    password: z.string().min(12).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid staff payload'});
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  if (db.prepare(`SELECT id FROM users WHERE email = ?`).get(email)) {
    res.status(409).json({error: 'User with this email already exists'});
    return;
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const ph = await hashPassword(parsed.data.password);
  db.prepare(
    `INSERT INTO users (id, email, name, phone_enc, role, password_hash, email_verified, phone_verified, mfa_enabled, created_at, updated_at)
     VALUES (?, ?, ?, '', 'STAFF', ?, 1, 0, 0, ?, ?)`
  ).run(id, email, sanitizePlainText(parsed.data.name, 80), ph, now, now);

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'STAFF_CREATED',
    entityType: 'User',
    entityId: id,
    details: {staffEmail: email},
    ipAddress: getClientIp(req),
  });

  res.status(201).json({id, email, name: parsed.data.name, role: 'STAFF'});
});

authRouter.delete('/staff/:id', requireRole('SUPER_ADMIN'), (req, res) => {
  const targetId = String(req.params.id);
  if (targetId === req.authUser!.id) {
    res.status(400).json({error: 'Cannot remove your own Super Admin account'});
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`UPDATE users SET deleted_at = ?, updated_at = ? WHERE id = ? AND role = 'STAFF'`).run(
    now,
    now,
    targetId
  );
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ?`).run(now, targetId);

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'STAFF_REMOVED',
    entityType: 'User',
    entityId: targetId,
    ipAddress: getClientIp(req),
  });

  res.json({ok: true});
});
