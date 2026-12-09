import crypto from 'node:crypto';
import {Router} from 'express';
import {z} from 'zod';
import {createNotification, writeAuditLog} from '../audit.ts';
import {getClientIp, requireAuth, requireRole} from '../authMiddleware.ts';
import {db} from '../db.ts';
import {sendLeadAlertEmail} from '../mailer.ts';
import {checkRateLimit, decryptField, encryptField, maskPhone, sanitizePlainText} from '../security.ts';

export const leadsRouter = Router();

// ---------------------------------------------------------------------------
// Buyer Enquiries (Requires verified email)
// ---------------------------------------------------------------------------
const enquirySchema = z.object({
  vehicleId: z.string().min(1),
  phone: z.string().min(8).max(20),
  message: z.string().min(5).max(1500),
  offerPrice: z.coerce.number().int().min(10000).max(10000000).optional().nullable(),
  honeypot: z.string().max(0).optional(),
});

leadsRouter.post('/enquiries', requireAuth, (req, res) => {
  const rl = checkRateLimit(`enquiry:${req.authUser!.id}`, 10, 60 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: 'Too many enquiries sent recently. Please try again later.'});
    return;
  }
  if (req.body?.honeypot) {
    res.status(400).json({error: 'Invalid request'});
    return;
  }

  const parsed = enquirySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid enquiry details'});
    return;
  }

  const vehicle = db
    .prepare(`SELECT id, brand, model, year, asking_price, negotiable FROM vehicles WHERE id = ? AND deleted_at IS NULL`)
    .get(parsed.data.vehicleId) as
    | {id: string; brand: string; model: string; year: number; asking_price: number; negotiable: number}
    | undefined;
  if (!vehicle) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }

  if (parsed.data.offerPrice !== undefined && parsed.data.offerPrice !== null) {
    if (!vehicle.negotiable) {
      res.status(400).json({error: 'This motorcycle has a fixed transparent price and does not accept offers.'});
      return;
    }
    const minOffer = Math.max(10000, Math.round(Number(vehicle.asking_price) * 0.6));
    const maxOffer = Number(vehicle.asking_price);
    if (parsed.data.offerPrice < minOffer || parsed.data.offerPrice > maxOffer) {
      res.status(400).json({
        error: `Offer price must be between ₹${minOffer.toLocaleString('en-IN')} and ₹${maxOffer.toLocaleString('en-IN')}.`,
      });
      return;
    }
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO enquiries (id, vehicle_id, user_id, buyer_name, buyer_email, buyer_phone_enc, message, offer_price, pipeline_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'New', ?, ?)`
  ).run(
    id,
    vehicle.id,
    req.authUser!.id,
    req.authUser!.name,
    req.authUser!.email,
    encryptField(sanitizePlainText(parsed.data.phone, 20)),
    sanitizePlainText(parsed.data.message, 1500),
    parsed.data.offerPrice || null,
    now,
    now
  );

  createNotification({
    audience: 'ADMIN',
    title: `New Enquiry · ${vehicle.year} ${vehicle.brand} ${vehicle.model}`,
    body: `${req.authUser!.name} (${req.authUser!.email}) sent an enquiry.`,
    link: '/admin?tab=leads',
  });
  createNotification({
    userId: req.authUser!.id,
    audience: 'BUYER',
    title: 'Enquiry Confirmed',
    body: `Your enquiry for ${vehicle.year} ${vehicle.brand} ${vehicle.model} has been received by our showroom team.`,
  });

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'ENQUIRY_CREATED',
    entityType: 'Enquiry',
    entityId: id,
    details: {vehicleId: vehicle.id},
    ipAddress: getClientIp(req),
  });

  const dealerRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_profile'`).get() as
    | {value_json: string}
    | undefined;
  const dealer = dealerRow ? JSON.parse(dealerRow.value_json) : {};
  void sendLeadAlertEmail(
    dealer.email || '',
    `New Enquiry · ${vehicle.year} ${vehicle.brand} ${vehicle.model}`,
    `${req.authUser!.name} (${req.authUser!.email}) asked: ${sanitizePlainText(parsed.data.message, 300)}`,
    dealer.businessName || 'Dakshin Motors'
  );

  res.status(201).json({id, status: 'New'});
});

// ---------------------------------------------------------------------------
// Test Ride Booking
// ---------------------------------------------------------------------------
const testRideSchema = z.object({
  vehicleId: z.string().min(1),
  branchId: z.string().min(1),
  preferredDate: z.string().min(8).max(20),
  preferredSlot: z.string().min(3).max(40),
  phone: z.string().min(8).max(20),
  notes: z.string().max(500).optional().default(''),
});

leadsRouter.post('/test-rides', requireAuth, (req, res) => {
  const rl = checkRateLimit(`testride:${req.authUser!.id}`, 6, 60 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: 'Booking limit reached. Please try again later.'});
    return;
  }

  const parsed = testRideSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid booking details'});
    return;
  }

  const vehicle = db
    .prepare(`SELECT id, brand, model, year FROM vehicles WHERE id = ? AND deleted_at IS NULL`)
    .get(parsed.data.vehicleId) as {id: string; brand: string; model: string; year: number} | undefined;
  if (!vehicle) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }

  const branch = db
    .prepare(`SELECT id FROM branches WHERE id = ? AND is_active = 1`)
    .get(parsed.data.branchId) as {id: string} | undefined;
  if (!branch) {
    res.status(400).json({error: 'Please choose a valid showroom for your test ride.'});
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO test_rides (id, vehicle_id, user_id, branch_id, preferred_date, preferred_slot, buyer_phone_enc, status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Requested', ?, ?, ?)`
  ).run(
    id,
    vehicle.id,
    req.authUser!.id,
    parsed.data.branchId,
    sanitizePlainText(parsed.data.preferredDate, 20),
    sanitizePlainText(parsed.data.preferredSlot, 40),
    encryptField(sanitizePlainText(parsed.data.phone, 20)),
    sanitizePlainText(parsed.data.notes, 500),
    now,
    now
  );

  createNotification({
    audience: 'ADMIN',
    title: `Test Ride Request · ${vehicle.year} ${vehicle.brand} ${vehicle.model}`,
    body: `${req.authUser!.name} requested ${parsed.data.preferredDate} (${parsed.data.preferredSlot}).`,
    link: '/admin?tab=leads',
  });

  const dealerRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_profile'`).get() as
    | {value_json: string}
    | undefined;
  const dealer = dealerRow ? JSON.parse(dealerRow.value_json) : {};
  void sendLeadAlertEmail(
    dealer.email || '',
    `Test Ride Request · ${vehicle.year} ${vehicle.brand} ${vehicle.model}`,
    `${req.authUser!.name} (${req.authUser!.email}) requested ${parsed.data.preferredDate} (${parsed.data.preferredSlot}).`,
    dealer.businessName || 'Dakshin Motors'
  );

  res.status(201).json({id, status: 'Requested'});
});

// ---------------------------------------------------------------------------
// Sell / Trade-In Lead Form (Public/Buyer with rate limit & honeypot)
// ---------------------------------------------------------------------------
const tradeInSchema = z.object({
  ownerName: z.string().min(2).max(80),
  ownerEmail: z.string().email(),
  ownerPhone: z.string().min(8).max(20),
  brand: z.string().min(2).max(60),
  model: z.string().min(1).max(80),
  year: z.coerce.number().int().min(1995).max(2027),
  kmDriven: z.coerce.number().int().min(0).max(500000),
  regCity: z.string().min(2).max(60),
  expectedPrice: z.coerce.number().int().min(5000).max(5000000),
  conditionNotes: z.string().max(1000).optional().default(''),
  dpdpConsent: z.literal(true),
  honeypot: z.string().max(0).optional(),
});

leadsRouter.post('/trade-ins', (req, res) => {
  const ip = getClientIp(req);
  const rl = checkRateLimit(`tradein:${ip}`, 5, 60 * 60 * 1000);
  if (!rl.allowed) {
    res.status(429).json({error: 'Too many submissions. Please try again later.'});
    return;
  }
  if (req.body?.honeypot) {
    res.status(400).json({error: 'Invalid submission'});
    return;
  }

  const parsed = tradeInSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid trade-in details'});
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO trade_in_leads (
      id, user_id, owner_name, owner_email, owner_phone_enc, brand, model, year, km_driven,
      reg_city, expected_price, condition_notes, pipeline_status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'New', ?, ?)`
  ).run(
    id,
    req.authUser?.id || null,
    sanitizePlainText(parsed.data.ownerName, 80),
    parsed.data.ownerEmail.trim().toLowerCase(),
    encryptField(sanitizePlainText(parsed.data.ownerPhone, 20)),
    sanitizePlainText(parsed.data.brand, 60),
    sanitizePlainText(parsed.data.model, 80),
    parsed.data.year,
    parsed.data.kmDriven,
    sanitizePlainText(parsed.data.regCity, 60),
    parsed.data.expectedPrice,
    sanitizePlainText(parsed.data.conditionNotes, 1000),
    now,
    now
  );

  createNotification({
    audience: 'ADMIN',
    title: `Trade-In Valuation Lead · ${parsed.data.year} ${parsed.data.brand} ${parsed.data.model}`,
    body: `${parsed.data.ownerName} from ${parsed.data.regCity} expects ₹${parsed.data.expectedPrice.toLocaleString('en-IN')}.`,
    link: '/admin?tab=leads',
  });

  const dealerRow = db.prepare(`SELECT value_json FROM settings WHERE key = 'dealer_profile'`).get() as
    | {value_json: string}
    | undefined;
  const dealer = dealerRow ? JSON.parse(dealerRow.value_json) : {};
  void sendLeadAlertEmail(
    dealer.email || '',
    `Trade-In Valuation · ${parsed.data.year} ${parsed.data.brand} ${parsed.data.model}`,
    `${parsed.data.ownerName} (${parsed.data.regCity}) expects ₹${parsed.data.expectedPrice.toLocaleString('en-IN')}.`,
    dealer.businessName || 'Dakshin Motors'
  );

  res.status(201).json({id, status: 'New'});
});

// ---------------------------------------------------------------------------
// Buyer Private Activity (Strict IDOR prevention: scoped to req.authUser.id)
// ---------------------------------------------------------------------------
leadsRouter.get('/my/activity', requireAuth, (req, res) => {
  const uid = req.authUser!.id;
  const enquiries = db
    .prepare(
      `SELECT e.id, e.vehicle_id, e.message, e.offer_price, e.pipeline_status, e.created_at,
              v.brand, v.model, v.year, v.slug, v.asking_price, v.cover_image_url
       FROM enquiries e
       LEFT JOIN vehicles v ON v.id = e.vehicle_id
       WHERE e.user_id = ?
       ORDER BY e.created_at DESC`
    )
    .all(uid);

  const testRides = db
    .prepare(
      `SELECT t.id, t.vehicle_id, t.preferred_date, t.preferred_slot, t.status, t.created_at,
              v.brand, v.model, v.year, v.slug, v.cover_image_url, b.name as branch_name, b.city as branch_city
       FROM test_rides t
       LEFT JOIN vehicles v ON v.id = t.vehicle_id
       LEFT JOIN branches b ON b.id = t.branch_id
       WHERE t.user_id = ?
       ORDER BY t.created_at DESC`
    )
    .all(uid);

  const wishlist = db
    .prepare(
      `SELECT v.id, v.slug, v.brand, v.model, v.variant, v.year, v.km_driven as kmDriven,
              v.fuel, v.asking_price as askingPrice, v.location_city as locationCity,
              v.status, v.cover_image_url as coverImageUrl, v.owner_count as ownerCount,
              v.condition_grade as conditionGrade
       FROM wishlists w
       JOIN vehicles v ON v.id = w.vehicle_id
       WHERE w.user_id = ? AND v.deleted_at IS NULL
       ORDER BY w.created_at DESC`
    )
    .all(uid);

  const compare = db
    .prepare(
      `SELECT v.id, v.slug, v.brand, v.model, v.variant, v.year, v.km_driven as kmDriven,
              v.fuel, v.engine_cc as engineCc, v.owner_count as ownerCount, v.rto_code as rtoCode,
              v.condition_grade as conditionGrade, v.asking_price as askingPrice, v.location_city as locationCity,
              v.insurance_type as insuranceType, v.cover_image_url as coverImageUrl
       FROM compare_lists c
       JOIN vehicles v ON v.id = c.vehicle_id
       WHERE c.user_id = ? AND v.deleted_at IS NULL
       ORDER BY c.created_at ASC`
    )
    .all(uid);

  res.json({enquiries, testRides, wishlist, compare});
});

// Wishlist & Compare toggles (Buyers only)
leadsRouter.post('/wishlist/:vehicleId', requireRole('BUYER'), (req, res) => {
  const vehicleId = String(req.params.vehicleId);
  const v = db
    .prepare(`SELECT id, status FROM vehicles WHERE id = ? AND deleted_at IS NULL`)
    .get(vehicleId) as {id: string; status: string} | undefined;
  if (!v || ['Draft', 'Archived'].includes(v.status)) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }
  db.prepare(`INSERT OR IGNORE INTO wishlists (user_id, vehicle_id, created_at) VALUES (?, ?, ?)`).run(
    req.authUser!.id,
    vehicleId,
    new Date().toISOString()
  );
  res.json({saved: true});
});

leadsRouter.delete('/wishlist/:vehicleId', requireRole('BUYER'), (req, res) => {
  db.prepare(`DELETE FROM wishlists WHERE user_id = ? AND vehicle_id = ?`).run(
    req.authUser!.id,
    String(req.params.vehicleId)
  );
  res.json({saved: false});
});

leadsRouter.post('/compare/:vehicleId', requireRole('BUYER'), (req, res) => {
  const vehicleId = String(req.params.vehicleId);
  const v = db
    .prepare(`SELECT id, status FROM vehicles WHERE id = ? AND deleted_at IS NULL`)
    .get(vehicleId) as {id: string; status: string} | undefined;
  if (!v || ['Draft', 'Archived'].includes(v.status)) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }
  const count = (
    db.prepare(`SELECT COUNT(*) as c FROM compare_lists WHERE user_id = ?`).get(req.authUser!.id) as {c: number}
  ).c;
  if (count >= 3) {
    res.status(400).json({error: 'You can compare up to 3 motorcycles side by side.'});
    return;
  }
  db.prepare(`INSERT OR IGNORE INTO compare_lists (user_id, vehicle_id, created_at) VALUES (?, ?, ?)`).run(
    req.authUser!.id,
    vehicleId,
    new Date().toISOString()
  );
  res.json({added: true});
});

leadsRouter.delete('/compare/:vehicleId', requireRole('BUYER'), (req, res) => {
  db.prepare(`DELETE FROM compare_lists WHERE user_id = ? AND vehicle_id = ?`).run(
    req.authUser!.id,
    String(req.params.vehicleId)
  );
  res.json({added: false});
});

// ---------------------------------------------------------------------------
// Admin / Staff Lead Management Inbox
// ---------------------------------------------------------------------------
leadsRouter.get('/admin/inbox', requireRole('SUPER_ADMIN', 'STAFF'), (_req, res) => {
  const enquiries = db
    .prepare(
      `SELECT e.*, v.brand, v.model, v.year, v.asking_price, v.cover_image_url
       FROM enquiries e
       LEFT JOIN vehicles v ON v.id = e.vehicle_id
       ORDER BY e.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const testRides = db
    .prepare(
      `SELECT t.*, v.brand, v.model, v.year, v.cover_image_url,
              COALESCE(u.name, 'Customer') as buyer_name,
              COALESCE(u.email, '') as buyer_email,
              b.name as branch_name, b.city as branch_city
       FROM test_rides t
       LEFT JOIN vehicles v ON v.id = t.vehicle_id
       LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN branches b ON b.id = t.branch_id
       ORDER BY t.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const tradeIns = db.prepare(`SELECT * FROM trade_in_leads ORDER BY created_at DESC`).all() as Array<
    Record<string, unknown>
  >;

  res.json({
    enquiries: enquiries.map((e) => {
      const rawPhone = decryptField(String(e.buyer_phone_enc || ''));
      return {
        ...e,
        buyerPhone: rawPhone,
        buyerPhoneMasked: maskPhone(rawPhone),
        buyer_phone_enc: undefined,
      };
    }),
    testRides: testRides.map((t) => {
      const rawPhone = decryptField(String(t.buyer_phone_enc || ''));
      return {
        ...t,
        buyerPhone: rawPhone,
        buyerPhoneMasked: maskPhone(rawPhone),
        buyer_phone_enc: undefined,
      };
    }),
    tradeIns: tradeIns.map((ti) => {
      const rawPhone = decryptField(String(ti.owner_phone_enc || ''));
      return {
        ...ti,
        ownerPhone: rawPhone,
        ownerPhoneMasked: maskPhone(rawPhone),
        owner_phone_enc: undefined,
      };
    }),
  });
});

leadsRouter.patch('/admin/inbox/:type/:id', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const type = String(req.params.type);
  const id = String(req.params.id);
  const now = new Date().toISOString();

  if (type === 'enquiry') {
    const schema = z.object({
      pipelineStatus: z.enum(['New', 'Contacted', 'Visit scheduled', 'Negotiating', 'Won', 'Lost']).optional(),
      notes: z.string().max(1500).optional(),
      followUpAt: z.string().max(40).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({error: 'Invalid enquiry update'});
      return;
    }
    db.prepare(
      `UPDATE enquiries SET
        pipeline_status = COALESCE(?, pipeline_status),
        notes = COALESCE(?, notes),
        follow_up_at = COALESCE(?, follow_up_at),
        assignee_id = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      parsed.data.pipelineStatus || null,
      parsed.data.notes !== undefined ? sanitizePlainText(parsed.data.notes, 1500) : null,
      parsed.data.followUpAt || null,
      req.authUser!.id,
      now,
      id
    );
  } else if (type === 'test-ride') {
    const schema = z.object({
      status: z.enum(['Requested', 'Confirmed', 'Completed', 'Cancelled']),
      notes: z.string().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({error: 'Invalid test ride update'});
      return;
    }
    db.prepare(`UPDATE test_rides SET status = ?, notes = COALESCE(?, notes), updated_at = ? WHERE id = ?`).run(
      parsed.data.status,
      parsed.data.notes !== undefined ? sanitizePlainText(parsed.data.notes, 1000) : null,
      now,
      id
    );
  } else if (type === 'trade-in') {
    const schema = z.object({
      pipelineStatus: z.enum(['New', 'Contacted', 'Visit scheduled', 'Negotiating', 'Won', 'Lost']).optional(),
      staffNotes: z.string().max(1500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({error: 'Invalid trade-in update'});
      return;
    }
    db.prepare(
      `UPDATE trade_in_leads SET
        pipeline_status = COALESCE(?, pipeline_status),
        staff_notes = COALESCE(?, staff_notes),
        assignee_id = ?,
        updated_at = ?
       WHERE id = ?`
    ).run(
      parsed.data.pipelineStatus || null,
      parsed.data.staffNotes !== undefined ? sanitizePlainText(parsed.data.staffNotes, 1500) : null,
      req.authUser!.id,
      now,
      id
    );
  } else {
    res.status(400).json({error: 'Unknown lead type'});
    return;
  }

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'LEAD_UPDATED',
    entityType: type,
    entityId: id,
    ipAddress: getClientIp(req),
  });

  res.json({ok: true});
});
