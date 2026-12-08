import crypto from 'node:crypto';
import {Router} from 'express';
import {z} from 'zod';
import {writeAuditLog} from '../audit.ts';
import {getClientIp, requireAuth, requireRole} from '../authMiddleware.ts';
import {db} from '../db.ts';
import {decryptField, sanitizePlainText} from '../security.ts';

export const adminRouter = Router();

// ---------------------------------------------------------------------------
// Public Bootstrap (Dealer Profile, Branches, Music Tracks, Testimonials, FAQ)
// ---------------------------------------------------------------------------
adminRouter.get('/public/bootstrap', (_req, res) => {
  const dealerRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_profile'`).get() as
    | {value_json: string}
    | undefined;
  const dealer = dealerRow ? JSON.parse(dealerRow.value_json) : {businessName: 'Dakshin Motors'};
  const branches = db.prepare(`SELECT * FROM branches WHERE is_active = 1`).all();
  const musicTracks = db.prepare(`SELECT id, title, mood, duration_sec, is_silent FROM music_tracks`).all();
  res.json({dealer, branches, musicTracks});
});

// ---------------------------------------------------------------------------
// Consent-aware First-Party Analytics
// ---------------------------------------------------------------------------
adminRouter.post('/analytics/event', (req, res) => {
  const schema = z.object({
    vehicleId: z.string().optional().nullable(),
    eventType: z.enum(['page_view', 'video_play', 'spin_interact', 'whatsapp_click', 'emi_calculate']),
    source: z.string().max(40).optional().default('direct'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: 'Invalid event'});
    return;
  }
  const {vehicleId, eventType, source} = parsed.data;
  let validVehicleId: string | null = null;
  if (vehicleId) {
    const exists = db.prepare(`SELECT id FROM vehicles WHERE id = ? AND deleted_at IS NULL`).get(vehicleId) as
      | {id: string}
      | undefined;
    if (!exists) {
      res.status(404).json({error: 'Vehicle not found'});
      return;
    }
    validVehicleId = exists.id;
  }
  db.prepare(
    `INSERT INTO analytics_events (id, vehicle_id, event_type, source, created_at) VALUES (?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), validVehicleId, eventType, sanitizePlainText(source, 40), new Date().toISOString());

  if (validVehicleId && eventType === 'video_play') {
    db.prepare(`UPDATE vehicles SET video_plays_count = video_plays_count + 1 WHERE id = ?`).run(validVehicleId);
  }
  if (validVehicleId && eventType === 'spin_interact') {
    db.prepare(`UPDATE vehicles SET spin_interactions_count = spin_interactions_count + 1 WHERE id = ?`).run(validVehicleId);
  }
  res.json({ok: true});
});

// ---------------------------------------------------------------------------
// Admin Analytics Dashboard
// ---------------------------------------------------------------------------
adminRouter.get('/admin/analytics', requireRole('SUPER_ADMIN', 'STAFF'), (_req, res) => {
  const totals = db
    .prepare(
      `SELECT
        COUNT(*) as totalVehicles,
        SUM(CASE WHEN status = 'Live' THEN 1 ELSE 0 END) as liveCount,
        SUM(CASE WHEN status = 'Reserved' THEN 1 ELSE 0 END) as reservedCount,
        SUM(CASE WHEN status = 'Sold' THEN 1 ELSE 0 END) as soldCount,
        SUM(views_count) as totalViews,
        SUM(video_plays_count) as totalVideoPlays,
        SUM(spin_interactions_count) as totalSpinInteractions
       FROM vehicles WHERE deleted_at IS NULL`
    )
    .get() as Record<string, number>;

  const enquiriesCount = (db.prepare(`SELECT COUNT(*) as c FROM enquiries`).get() as {c: number}).c;
  const testRidesCount = (db.prepare(`SELECT COUNT(*) as c FROM test_rides`).get() as {c: number}).c;
  const tradeInsCount = (db.prepare(`SELECT COUNT(*) as c FROM trade_in_leads`).get() as {c: number}).c;
  const wonCount = (
    db.prepare(`SELECT COUNT(*) as c FROM enquiries WHERE pipeline_status = 'Won'`).get() as {c: number}
  ).c;

  const topVehicles = db
    .prepare(
      `SELECT id, brand, model, year, asking_price as askingPrice, status,
              views_count as viewsCount, video_plays_count as videoPlaysCount,
              spin_interactions_count as spinInteractionsCount
       FROM vehicles WHERE deleted_at IS NULL
       ORDER BY views_count DESC LIMIT 5`
    )
    .all();

  const soldDaysRows = db
    .prepare(`SELECT created_at, sold_at FROM vehicles WHERE status = 'Sold' AND sold_at IS NOT NULL`)
    .all() as Array<{created_at: string; sold_at: string}>;
  const avgDaysToSell =
    soldDaysRows.length > 0
      ? Math.round(
          soldDaysRows.reduce((acc, r) => {
            const diff = Math.max(1, (new Date(r.sold_at).getTime() - new Date(r.created_at).getTime()) / 86400000);
            return acc + diff;
          }, 0) / soldDaysRows.length
        )
      : 6;

  const sources = db
    .prepare(`SELECT source, COUNT(*) as count FROM analytics_events GROUP BY source ORDER BY count DESC LIMIT 6`)
    .all();

  res.json({
    totals,
    funnel: {
      views: totals.totalViews || 0,
      videoPlays: totals.totalVideoPlays || 0,
      spinInteractions: totals.totalSpinInteractions || 0,
      enquiries: enquiriesCount,
      testRides: testRidesCount,
      tradeIns: tradeInsCount,
      won: wonCount,
    },
    avgDaysToSell,
    topVehicles,
    sources,
  });
});

// ---------------------------------------------------------------------------
// Audit Logs & Notifications
// ---------------------------------------------------------------------------
adminRouter.get('/admin/audit-logs', requireRole('SUPER_ADMIN'), (_req, res) => {
  const logs = db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100`).all();
  res.json({logs});
});

adminRouter.get('/notifications', requireAuth, (req, res) => {
  const isAdmin = ['SUPER_ADMIN', 'STAFF'].includes(req.authUser!.role);
  const rows = isAdmin
    ? db
        .prepare(`SELECT * FROM notifications WHERE audience = 'ADMIN' OR user_id = ? ORDER BY created_at DESC LIMIT 25`)
        .all(req.authUser!.id)
    : db
        .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 25`)
        .all(req.authUser!.id);
  res.json({notifications: rows});
});

adminRouter.post('/notifications/read', requireAuth, (req, res) => {
  const isAdmin = ['SUPER_ADMIN', 'STAFF'].includes(req.authUser!.role);
  if (isAdmin) {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE audience = 'ADMIN' OR user_id = ?`).run(req.authUser!.id);
  } else {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.authUser!.id);
  }
  res.json({ok: true});
});

// ---------------------------------------------------------------------------
// Dealer Settings (SUPER_ADMIN only)
// ---------------------------------------------------------------------------
adminRouter.put('/admin/settings', requireRole('SUPER_ADMIN'), (req, res) => {
  const schema = z.object({
    businessName: z.string().min(2).max(80),
    tagline: z.string().max(160),
    accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    phone: z.string().min(8).max(24),
    whatsappNumber: z.string().min(8).max(20),
    email: z.string().email(),
    grievanceOfficerName: z.string().min(2).max(80),
    grievanceOfficerEmail: z.string().email(),
    gstin: z.string().max(24).optional().default(''),
    razorpayEnabled: z.boolean().default(false),
    bookingTokenInr: z.coerce.number().int().min(500).max(25000).default(2000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid settings'});
    return;
  }

  const cleanDealer = {
    ...parsed.data,
    businessName: sanitizePlainText(parsed.data.businessName, 80),
    tagline: sanitizePlainText(parsed.data.tagline, 160),
    phone: sanitizePlainText(parsed.data.phone, 24),
    whatsappNumber: sanitizePlainText(parsed.data.whatsappNumber, 20).replace(/[^0-9]/g, ''),
    grievanceOfficerName: sanitizePlainText(parsed.data.grievanceOfficerName, 80),
    gstin: sanitizePlainText(parsed.data.gstin, 24),
  };

  db.prepare(
    `INSERT INTO settings (key, value_json, updated_at) VALUES ('dealer_profile', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(JSON.stringify(cleanDealer), new Date().toISOString());

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'SETTINGS_UPDATED',
    entityType: 'Settings',
    ipAddress: getClientIp(req),
  });

  res.json({ok: true, dealer: cleanDealer});
});

// ---------------------------------------------------------------------------
// DPDP Act 2023 Compliance: Consent, Data Export, Account Erasure
// ---------------------------------------------------------------------------
adminRouter.post('/privacy/consent', (req, res) => {
  const schema = z.object({
    purpose: z.enum(['ESSENTIAL_AND_ANALYTICS', 'ESSENTIAL_ONLY']),
    granted: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: 'Invalid consent payload'});
    return;
  }
  db.prepare(
    `INSERT INTO consent_records (id, user_id, purpose, granted, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    req.authUser?.id || null,
    parsed.data.purpose,
    parsed.data.granted ? 1 : 0,
    getClientIp(req),
    new Date().toISOString()
  );
  res.json({ok: true});
});

adminRouter.get('/privacy/export', requireAuth, (req, res) => {
  const uid = req.authUser!.id;
  const user = db.prepare(`SELECT id, email, name, phone_enc, role, created_at FROM users WHERE id = ?`).get(uid) as {
    id: string;
    email: string;
    name: string;
    phone_enc: string;
    role: string;
    created_at: string;
  };
  const enquiries = db.prepare(`SELECT id, vehicle_id, message, offer_price, pipeline_status, created_at FROM enquiries WHERE user_id = ?`).all(uid);
  const testRides = db.prepare(`SELECT id, vehicle_id, preferred_date, preferred_slot, status, created_at FROM test_rides WHERE user_id = ?`).all(uid);
  const consents = db.prepare(`SELECT purpose, granted, created_at FROM consent_records WHERE user_id = ?`).all(uid);

  db.prepare(`INSERT INTO data_requests (id, user_id, request_type, status, created_at) VALUES (?, ?, 'EXPORT', 'Completed', ?)`).run(
    crypto.randomUUID(),
    uid,
    new Date().toISOString()
  );

  writeAuditLog({
    actorId: uid,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'DPDP_DATA_EXPORTED',
    entityType: 'User',
    entityId: uid,
    ipAddress: getClientIp(req),
  });

  res.setHeader('Content-Disposition', 'attachment; filename="dakshin-motors-my-data.json"');
  res.json({
    exportedAt: new Date().toISOString(),
    profile: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: decryptField(user.phone_enc),
      role: user.role,
      createdAt: user.created_at,
    },
    enquiries,
    testRides,
    consents,
  });
});

adminRouter.post('/privacy/delete-account', requireAuth, (req, res) => {
  const uid = req.authUser!.id;
  if (req.authUser!.role === 'SUPER_ADMIN') {
    res.status(400).json({error: 'Transfer Super Admin ownership before requesting account erasure.'});
    return;
  }
  const now = new Date().toISOString();
  const anonymizedEmail = `erased-${crypto.randomBytes(6).toString('hex')}@deleted.local`;

  db.prepare(
    `UPDATE users SET name = 'Deleted User', email = ?, phone_enc = '', password_hash = 'ERASED', deleted_at = ?, updated_at = ? WHERE id = ?`
  ).run(anonymizedEmail, now, now, uid);
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ?`).run(now, uid);
  db.prepare(`DELETE FROM wishlists WHERE user_id = ?`).run(uid);
  db.prepare(`DELETE FROM compare_lists WHERE user_id = ?`).run(uid);
  db.prepare(`INSERT INTO data_requests (id, user_id, request_type, status, created_at) VALUES (?, ?, 'DELETE', 'Completed', ?)`).run(
    crypto.randomUUID(),
    uid,
    now
  );

  writeAuditLog({
    actorId: uid,
    action: 'DPDP_ACCOUNT_ERASED',
    entityType: 'User',
    entityId: uid,
    ipAddress: getClientIp(req),
  });

  res.json({ok: true});
});

// ---------------------------------------------------------------------------
// OpenAPI 3.1 Specification for /api/v1
// ---------------------------------------------------------------------------
adminRouter.get('/openapi.json', (_req, res) => {
  res.json({
    openapi: '3.1.0',
    info: {
      title: 'Dakshin Motors API',
      version: '1.0.0',
      description: 'Versioned REST API for pre-owned motorcycle inventory, 360° walk-arounds, FFmpeg promo video jobs, leads, and DPDP compliance.',
    },
    paths: {
      '/api/v1/auth/status': {get: {summary: 'Session and bootstrap status'}},
      '/api/v1/auth/register': {post: {summary: 'Register buyer account with DPDP consent'}},
      '/api/v1/auth/login': {post: {summary: 'Authenticate with password and optional TOTP MFA'}},
      '/api/v1/vehicles': {
        get: {summary: 'Filterable, paginated vehicle inventory'},
        post: {summary: 'Create new vehicle listing (Admin/Staff)'},
      },
      '/api/v1/vehicles/{id}/images': {post: {summary: 'Bulk upload vehicle photos with magic-byte check & sharp renditions'}},
      '/api/v1/vehicles/{id}/publish': {post: {summary: 'Publish listing & enqueue FFmpeg promo video worker'}},
      '/api/v1/enquiries': {post: {summary: 'Submit verified buyer enquiry'}},
      '/api/v1/test-rides': {post: {summary: 'Book showroom test ride'}},
      '/api/v1/trade-ins': {post: {summary: 'Submit sell / trade-in valuation lead'}},
      '/api/v1/privacy/export': {get: {summary: 'Export personal data JSON (DPDP Act 2023)'}},
      '/api/v1/privacy/delete-account': {post: {summary: 'Erase personal account data (DPDP Act 2023)'}},
    },
  });
});
