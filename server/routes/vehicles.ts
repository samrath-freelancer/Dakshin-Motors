import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Router} from 'express';
import multer from 'multer';
import {z} from 'zod';
import {writeAuditLog} from '../audit.ts';
import {getClientIp, requireRole} from '../authMiddleware.ts';
import {db, STORAGE_DIRS} from '../db.ts';
import {
  enqueueVideoGeneration,
  processAndStoreVehicleImage,
  syncSpin360FromImages,
  type VideoTemplateStyle,
} from '../mediaWorker.ts';
import {checkRateLimit, sanitizePlainText} from '../security.ts';

export const vehiclesRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: 15 * 1024 * 1024, files: 40},
});

function branchExists(branchId: string): boolean {
  if (!branchId) return false;
  const row = db.prepare(`SELECT id FROM branches WHERE id = ?`).get(branchId) as {id: string} | undefined;
  return Boolean(row);
}

function makeSlug(year: number, brand: string, model: string, city: string): string {
  const base = `${year}-${brand}-${model}-${city}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${base}-${suffix}`;
}

function formatVehicleRow(v: Record<string, unknown>) {
  return {
    id: v.id,
    slug: v.slug,
    brand: v.brand,
    model: v.model,
    variant: v.variant,
    year: v.year,
    regYear: v.reg_year,
    kmDriven: v.km_driven,
    fuel: v.fuel,
    engineCc: v.engine_cc,
    color: v.color,
    ownerCount: v.owner_count,
    regState: v.reg_state,
    rtoCode: v.rto_code,
    insuranceType: v.insurance_type,
    insuranceValidUntil: v.insurance_valid_until,
    rcAvailable: Boolean(v.rc_available),
    serviceHistory: v.service_history,
    accidentFree: Boolean(v.accident_free),
    conditionGrade: v.condition_grade,
    askingPrice: v.asking_price,
    negotiable: Boolean(v.negotiable),
    branchId: v.branch_id,
    locationCity: v.location_city,
    status: v.status,
    description: v.description,
    highlights: JSON.parse(String(v.highlights_json || '[]')),
    inspection: JSON.parse(String(v.inspection_json || '{}')),
    coverImageUrl: v.cover_image_url,
    plateBlurEnabled: Boolean(v.plate_blur_enabled),
    viewsCount: v.views_count,
    videoPlaysCount: v.video_plays_count,
    spinInteractionsCount: v.spin_interactions_count,
    soldAt: v.sold_at,
    createdAt: v.created_at,
    updatedAt: v.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Public & Admin Inventory List with Filters, Sort, Pagination
// ---------------------------------------------------------------------------
vehiclesRouter.get('/', (req, res) => {
  const isAdmin = req.authUser && ['SUPER_ADMIN', 'STAFF'].includes(req.authUser.role);
  const q = String(req.query.q || '').trim().toLowerCase();
  const brand = String(req.query.brand || '').trim();
  const fuel = String(req.query.fuel || '').trim();
  const location = String(req.query.location || '').trim();
  const condition = String(req.query.condition || '').trim();
  const statusParam = String(req.query.status || '').trim();
  const ownersMax = req.query.owners ? Number(req.query.owners) : null;
  const yearMin = req.query.yearMin ? Number(req.query.yearMin) : null;
  const priceMin = req.query.priceMin ? Number(req.query.priceMin) : null;
  const priceMax = req.query.priceMax ? Number(req.query.priceMax) : null;
  const kmMax = req.query.kmMax ? Number(req.query.kmMax) : null;
  const sort = String(req.query.sort || 'newest');
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize || 24)));

  const where: string[] = ['v.deleted_at IS NULL'];
  const params: Array<string | number> = [];

  if (!isAdmin) {
    if (statusParam && ['Live', 'Reserved', 'Sold'].includes(statusParam)) {
      where.push('v.status = ?');
      params.push(statusParam);
    } else {
      where.push("v.status IN ('Live', 'Reserved', 'Sold')");
    }
  } else if (statusParam && statusParam !== 'ALL') {
    where.push('v.status = ?');
    params.push(statusParam);
  }

  if (q) {
    where.push('(LOWER(v.brand) LIKE ? OR LOWER(v.model) LIKE ? OR LOWER(v.variant) LIKE ? OR LOWER(v.location_city) LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (brand && brand !== 'ALL') {
    where.push('v.brand = ?');
    params.push(brand);
  }
  if (fuel && fuel !== 'ALL') {
    where.push('v.fuel = ?');
    params.push(fuel);
  }
  if (location && location !== 'ALL') {
    where.push('v.location_city = ?');
    params.push(location);
  }
  if (condition && condition !== 'ALL') {
    where.push('v.condition_grade = ?');
    params.push(condition);
  }
  if (ownersMax && Number.isFinite(ownersMax)) {
    where.push('v.owner_count <= ?');
    params.push(ownersMax);
  }
  if (yearMin && Number.isFinite(yearMin)) {
    where.push('v.year >= ?');
    params.push(yearMin);
  }
  if (priceMin !== null && Number.isFinite(priceMin)) {
    where.push('v.asking_price >= ?');
    params.push(priceMin);
  }
  if (priceMax !== null && Number.isFinite(priceMax)) {
    where.push('v.asking_price <= ?');
    params.push(priceMax);
  }
  if (kmMax !== null && Number.isFinite(kmMax)) {
    where.push('v.km_driven <= ?');
    params.push(kmMax);
  }

  let orderBy = 'v.created_at DESC';
  if (sort === 'price_asc') orderBy = 'v.asking_price ASC';
  else if (sort === 'price_desc') orderBy = 'v.asking_price DESC';
  else if (sort === 'km_asc') orderBy = 'v.km_driven ASC';
  else if (sort === 'year_desc') orderBy = 'v.year DESC';
  else if (sort === 'popular') orderBy = 'v.views_count DESC';

  const whereSql = where.join(' AND ');
  const totalRow = db.prepare(`SELECT COUNT(*) as c FROM vehicles v WHERE ${whereSql}`).get(...params) as {c: number};

  const rows = db
    .prepare(
      `SELECT v.*,
              s.mode as spin_mode,
              (SELECT COUNT(*) FROM vehicle_images vi WHERE vi.vehicle_id = v.id) as image_count,
              (SELECT horizontal_mp4_url FROM video_assets va WHERE va.vehicle_id = v.id ORDER BY va.created_at DESC LIMIT 1) as video_url,
              (SELECT status FROM video_jobs vj WHERE vj.vehicle_id = v.id ORDER BY vj.created_at DESC LIMIT 1) as video_job_status
       FROM vehicles v
       LEFT JOIN spin_360 s ON s.vehicle_id = v.id
       WHERE ${whereSql}
       ORDER BY CASE WHEN v.status = 'Sold' THEN 1 ELSE 0 END, ${orderBy}
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

  res.json({
    total: totalRow.c,
    page,
    pageSize,
    items: rows.map((r) => ({
      ...formatVehicleRow(r),
      spinMode: r.spin_mode || 'PHOTO_TOUR',
      imageCount: Number(r.image_count || 0),
      hasVideo: Boolean(r.video_url),
      videoUrl: r.video_url || '',
      videoJobStatus: r.video_job_status || null,
    })),
  });
});

// ---------------------------------------------------------------------------
// CSV Inventory Export (Admin / Staff)
// ---------------------------------------------------------------------------
vehiclesRouter.get('/export/csv', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT id, brand, model, variant, year, km_driven, fuel, engine_cc, owner_count, rto_code, condition_grade, asking_price, location_city, status, created_at
       FROM vehicles WHERE deleted_at IS NULL ORDER BY created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const headers = [
    'ID',
    'Brand',
    'Model',
    'Variant',
    'Year',
    'Km Driven',
    'Fuel',
    'Engine CC',
    'Owners',
    'RTO',
    'Grade',
    'Price INR',
    'City',
    'Status',
    'Created At',
  ];
  const escapeCsv = (val: unknown) => {
    let str = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  };
  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      [
        r.id,
        r.brand,
        r.model,
        r.variant,
        r.year,
        r.km_driven,
        r.fuel,
        r.engine_cc,
        r.owner_count,
        r.rto_code,
        r.condition_grade,
        r.asking_price,
        r.location_city,
        r.status,
        r.created_at,
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'INVENTORY_CSV_EXPORTED',
    entityType: 'Vehicle',
    details: {count: rows.length},
    ipAddress: getClientIp(req),
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="dakshin-motors-inventory.csv"');
  res.send(lines.join('\n'));
});

// ---------------------------------------------------------------------------
// Vehicle Detail by ID or Slug
// ---------------------------------------------------------------------------
vehiclesRouter.get('/:idOrSlug', (req, res) => {
  const key = String(req.params.idOrSlug);
  const isAdmin = req.authUser && ['SUPER_ADMIN', 'STAFF'].includes(req.authUser.role);
  const v = db
    .prepare(`SELECT * FROM vehicles WHERE (id = ? OR slug = ?) AND deleted_at IS NULL`)
    .get(key, key) as Record<string, unknown> | undefined;

  if (!v || (!isAdmin && ['Draft', 'Archived'].includes(String(v.status)))) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }

  db.prepare(`UPDATE vehicles SET views_count = views_count + 1 WHERE id = ?`).run(v.id as string);

  const images = db
    .prepare(
      `SELECT id, thumb_url as thumbUrl, medium_url as mediumUrl, large_url as largeUrl,
              category, angle_deg as angleDeg, sort_order as sortOrder, is_cover as isCover,
              plate_blurred as plateBlurred, width, height
       FROM vehicle_images WHERE vehicle_id = ? ORDER BY sort_order ASC, created_at ASC`
    )
    .all(v.id as string);

  const spin = db.prepare(`SELECT * FROM spin_360 WHERE vehicle_id = ?`).get(v.id as string) as
    | {
        mode: string;
        frame_urls_json: string;
        thumb_urls_json: string;
        hotspots_json: string;
        coverage_score: number;
        gaps_warning: string;
      }
    | undefined;

  const latestVideo = db
    .prepare(`SELECT * FROM video_assets WHERE vehicle_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(v.id as string) as Record<string, unknown> | undefined;

  const latestJob = db
    .prepare(`SELECT * FROM video_jobs WHERE vehicle_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(v.id as string) as Record<string, unknown> | undefined;

  const similar = db
    .prepare(
      `SELECT id, slug, brand, model, variant, year, km_driven, fuel, asking_price, location_city, status, cover_image_url, owner_count, condition_grade
       FROM vehicles
       WHERE id != ? AND deleted_at IS NULL AND status IN ('Live', 'Reserved')
       ORDER BY ABS(asking_price - ?) ASC
       LIMIT 3`
    )
    .all(v.id as string, Number(v.asking_price)) as Array<Record<string, unknown>>;

  const branch = v.branch_id
    ? db.prepare(`SELECT * FROM branches WHERE id = ?`).get(v.branch_id as string)
    : null;

  res.json({
    vehicle: formatVehicleRow(v),
    branch,
    images,
    spin: spin
      ? {
          mode: spin.mode,
          frames: JSON.parse(spin.frame_urls_json),
          thumbs: JSON.parse(spin.thumb_urls_json),
          hotspots: JSON.parse(spin.hotspots_json),
          coverageScore: spin.coverage_score,
          gapsWarning: spin.gaps_warning,
        }
      : {mode: 'PHOTO_TOUR', frames: [], thumbs: [], hotspots: [], coverageScore: 0, gapsWarning: ''},
    videoAsset: latestVideo
      ? {
          id: latestVideo.id,
          templateStyle: latestVideo.template_style,
          verticalMp4Url: latestVideo.vertical_mp4_url,
          horizontalMp4Url: latestVideo.horizontal_mp4_url,
          posterUrl: latestVideo.poster_url,
          hlsManifestUrl: latestVideo.hls_manifest_url,
          transcript: latestVideo.transcript,
          durationSec: latestVideo.duration_sec,
        }
      : null,
    videoJob: latestJob
      ? {
          id: latestJob.id,
          templateStyle: latestJob.template_style,
          status: latestJob.status,
          progress: latestJob.progress,
          errorMessage: latestJob.error_message,
        }
      : null,
    similar: similar.map((s) => ({
      id: s.id,
      slug: s.slug,
      brand: s.brand,
      model: s.model,
      variant: s.variant,
      year: s.year,
      kmDriven: s.km_driven,
      fuel: s.fuel,
      askingPrice: s.asking_price,
      locationCity: s.location_city,
      status: s.status,
      coverImageUrl: s.cover_image_url,
      ownerCount: s.owner_count,
      conditionGrade: s.condition_grade,
    })),
  });
});

// ---------------------------------------------------------------------------
// Create / Update / Duplicate Vehicle (Admin / Staff)
// ---------------------------------------------------------------------------
const vehicleInputSchema = z.object({
  brand: z.string().min(1).max(60),
  model: z.string().min(1).max(80),
  variant: z.string().min(1).max(100).default('Standard'),
  year: z.coerce.number().int().min(1995).max(2027),
  regYear: z.coerce.number().int().min(1995).max(2027),
  kmDriven: z.coerce.number().int().min(0).max(500000),
  fuel: z.enum(['Petrol', 'Electric']),
  engineCc: z.coerce.number().int().min(0).max(2500),
  color: z.string().min(1).max(50),
  ownerCount: z.coerce.number().int().min(1).max(10),
  regState: z.string().min(2).max(50),
  rtoCode: z.string().min(2).max(15),
  insuranceType: z.string().min(2).max(60),
  insuranceValidUntil: z.string().max(30).optional().default(''),
  rcAvailable: z.boolean().default(true),
  serviceHistory: z.string().max(200).optional().default('Authorized Service History'),
  accidentFree: z.boolean().default(true),
  conditionGrade: z.enum(['A', 'B', 'C']).default('A'),
  askingPrice: z.coerce.number().int().min(10000).max(10000000),
  negotiable: z.boolean().default(true),
  branchId: z.string().optional().default('branch-blr'),
  locationCity: z.string().min(2).max(60),
  status: z.enum(['Draft', 'Processing', 'Live', 'Reserved', 'Sold', 'Archived']).default('Draft'),
  description: z.string().min(10).max(3000),
  highlights: z.array(z.string().max(120)).max(10).default([]),
  plateBlurEnabled: z.boolean().default(true),
});

vehiclesRouter.post('/', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const parsed = vehicleInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid vehicle fields'});
    return;
  }
  const d = parsed.data;
  if (d.branchId && !branchExists(d.branchId)) {
    res.status(400).json({error: 'Selected showroom branch could not be found.'});
    return;
  }
  const id = crypto.randomUUID();
  const slug = makeSlug(d.year, d.brand, d.model, d.locationCity);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO vehicles (
      id, slug, brand, model, variant, year, reg_year, km_driven, fuel, engine_cc, color,
      owner_count, reg_state, rto_code, insurance_type, insurance_valid_until, rc_available,
      service_history, accident_free, condition_grade, asking_price, negotiable, branch_id,
      location_city, status, description, highlights_json, inspection_json, cover_image_url,
      plate_blur_enabled, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
  ).run(
    id,
    slug,
    sanitizePlainText(d.brand, 60),
    sanitizePlainText(d.model, 80),
    sanitizePlainText(d.variant, 100),
    d.year,
    d.regYear,
    d.kmDriven,
    d.fuel,
    d.engineCc,
    sanitizePlainText(d.color, 50),
    d.ownerCount,
    sanitizePlainText(d.regState, 50),
    sanitizePlainText(d.rtoCode.toUpperCase(), 15),
    sanitizePlainText(d.insuranceType, 60),
    sanitizePlainText(d.insuranceValidUntil, 30),
    d.rcAvailable ? 1 : 0,
    sanitizePlainText(d.serviceHistory, 200),
    d.accidentFree ? 1 : 0,
    d.conditionGrade,
    d.askingPrice,
    d.negotiable ? 1 : 0,
    d.branchId,
    sanitizePlainText(d.locationCity, 60),
    d.status,
    sanitizePlainText(d.description, 3000),
    JSON.stringify(d.highlights.map((h) => sanitizePlainText(h, 120))),
    JSON.stringify({
      engineCompression: 'Inspected',
      frameAlignment: 'Straight',
      brakesAndPads: 'Checked',
      tyresFrontRear: 'Checked',
      electricalsAndBattery: 'Nominal',
      chassisAndEngineMatch: 'RC Verified',
    }),
    d.plateBlurEnabled ? 1 : 0,
    req.authUser!.id,
    now,
    now
  );

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'VEHICLE_CREATED',
    entityType: 'Vehicle',
    entityId: id,
    details: {brand: d.brand, model: d.model, askingPrice: d.askingPrice},
    ipAddress: getClientIp(req),
  });

  res.status(201).json({id, slug});
});

vehiclesRouter.patch('/:id', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare(`SELECT * FROM vehicles WHERE id = ? AND deleted_at IS NULL`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }

  const partialSchema = vehicleInputSchema.partial();
  const parsed = partialSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: parsed.error.issues[0]?.message || 'Invalid update payload'});
    return;
  }
  const d = parsed.data;
  if (d.branchId && !branchExists(d.branchId)) {
    res.status(400).json({error: 'Selected showroom branch could not be found.'});
    return;
  }
  const now = new Date().toISOString();
  const soldAt = d.status === 'Sold' && existing.status !== 'Sold' ? now : (existing.sold_at as string | null);

  db.prepare(
    `UPDATE vehicles SET
      brand = ?, model = ?, variant = ?, year = ?, reg_year = ?, km_driven = ?, fuel = ?, engine_cc = ?,
      color = ?, owner_count = ?, reg_state = ?, rto_code = ?, insurance_type = ?, insurance_valid_until = ?,
      rc_available = ?, service_history = ?, accident_free = ?, condition_grade = ?, asking_price = ?,
      negotiable = ?, branch_id = ?, location_city = ?, status = ?, description = ?, highlights_json = ?,
      plate_blur_enabled = ?, sold_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    sanitizePlainText(String(d.brand ?? existing.brand), 60),
    sanitizePlainText(String(d.model ?? existing.model), 80),
    sanitizePlainText(String(d.variant ?? existing.variant), 100),
    Number(d.year ?? existing.year),
    Number(d.regYear ?? existing.reg_year),
    Number(d.kmDriven ?? existing.km_driven),
    String(d.fuel ?? existing.fuel),
    Number(d.engineCc ?? existing.engine_cc),
    sanitizePlainText(String(d.color ?? existing.color), 50),
    Number(d.ownerCount ?? existing.owner_count),
    sanitizePlainText(String(d.regState ?? existing.reg_state), 50),
    sanitizePlainText(String(d.rtoCode ?? existing.rto_code).toUpperCase(), 15),
    sanitizePlainText(String(d.insuranceType ?? existing.insurance_type), 60),
    sanitizePlainText(String(d.insuranceValidUntil ?? existing.insurance_valid_until), 30),
    d.rcAvailable !== undefined ? (d.rcAvailable ? 1 : 0) : Number(existing.rc_available),
    sanitizePlainText(String(d.serviceHistory ?? existing.service_history), 200),
    d.accidentFree !== undefined ? (d.accidentFree ? 1 : 0) : Number(existing.accident_free),
    String(d.conditionGrade ?? existing.condition_grade),
    Number(d.askingPrice ?? existing.asking_price),
    d.negotiable !== undefined ? (d.negotiable ? 1 : 0) : Number(existing.negotiable),
    sanitizePlainText(String(d.branchId ?? existing.branch_id ?? ''), 60),
    sanitizePlainText(String(d.locationCity ?? existing.location_city), 60),
    String(d.status ?? existing.status),
    d.description ? sanitizePlainText(d.description, 3000) : String(existing.description),
    d.highlights ? JSON.stringify(d.highlights.map((h) => sanitizePlainText(h, 120))) : String(existing.highlights_json),
    d.plateBlurEnabled !== undefined ? (d.plateBlurEnabled ? 1 : 0) : Number(existing.plate_blur_enabled),
    soldAt,
    now,
    id
  );

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'VEHICLE_UPDATED',
    entityType: 'Vehicle',
    entityId: id,
    details: {updatedFields: Object.keys(d)},
    ipAddress: getClientIp(req),
  });

  res.json({ok: true});
});

vehiclesRouter.post('/:id/duplicate', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const srcId = String(req.params.id);
  const v = db.prepare(`SELECT * FROM vehicles WHERE id = ? AND deleted_at IS NULL`).get(srcId) as
    | Record<string, unknown>
    | undefined;
  if (!v) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }
  const newId = crypto.randomUUID();
  const slug = makeSlug(Number(v.year), String(v.brand), String(v.model), String(v.location_city));
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO vehicles (
      id, slug, brand, model, variant, year, reg_year, km_driven, fuel, engine_cc, color,
      owner_count, reg_state, rto_code, insurance_type, insurance_valid_until, rc_available,
      service_history, accident_free, condition_grade, asking_price, negotiable, branch_id,
      location_city, status, description, highlights_json, inspection_json, cover_image_url,
      plate_blur_enabled, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Draft', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId,
    slug,
    String(v.brand),
    String(v.model),
    String(v.variant),
    Number(v.year),
    Number(v.reg_year),
    Number(v.km_driven),
    String(v.fuel),
    Number(v.engine_cc),
    String(v.color),
    Number(v.owner_count),
    String(v.reg_state),
    String(v.rto_code),
    String(v.insurance_type),
    String(v.insurance_valid_until || ''),
    Number(v.rc_available),
    String(v.service_history || ''),
    Number(v.accident_free),
    String(v.condition_grade),
    Number(v.asking_price),
    Number(v.negotiable),
    String(v.branch_id || ''),
    String(v.location_city),
    String(v.description),
    String(v.highlights_json),
    String(v.inspection_json),
    String(v.cover_image_url || ''),
    Number(v.plate_blur_enabled),
    req.authUser!.id,
    now,
    now
  );

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'VEHICLE_DUPLICATED',
    entityType: 'Vehicle',
    entityId: newId,
    details: {sourceId: srcId},
    ipAddress: getClientIp(req),
  });

  res.status(201).json({id: newId, slug});
});

// ---------------------------------------------------------------------------
// Secure Bulk Image Upload + Sharp Processing + 360° Frame Sync
// ---------------------------------------------------------------------------
vehiclesRouter.post(
  '/:id/images',
  requireRole('SUPER_ADMIN', 'STAFF'),
  upload.array('files', 40),
  async (req, res) => {
    const rl = checkRateLimit(`upload:${req.authUser!.id}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({error: 'Upload rate limit exceeded. Wait a moment.'});
      return;
    }

    const vehicleId = String(req.params.id);
    const vehicle = db.prepare(`SELECT id, plate_blur_enabled, cover_image_url FROM vehicles WHERE id = ?`).get(vehicleId) as
      | {id: string; plate_blur_enabled: number; cover_image_url: string}
      | undefined;
    if (!vehicle) {
      res.status(404).json({error: 'Vehicle not found'});
      return;
    }

    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({error: 'No image files uploaded'});
      return;
    }

    const category = sanitizePlainText(String(req.body?.category || 'other'), 32);
    const startAngle = req.body?.startAngle !== undefined && req.body?.startAngle !== '' ? Number(req.body.startAngle) : null;
    const angleStep = req.body?.angleStep ? Number(req.body.angleStep) : 15;
    const blurPlate = req.body?.blurPlate === 'false' ? false : Boolean(vehicle.plate_blur_enabled);

    const existingCountRow = db
      .prepare(`SELECT COUNT(*) as c FROM vehicle_images WHERE vehicle_id = ?`)
      .get(vehicleId) as {c: number};
    let sortOrder = existingCountRow.c;

    const uploaded = [];
    const errors = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const angleDeg = startAngle !== null ? (startAngle + i * angleStep) % 360 : null;
        const isCover = !vehicle.cover_image_url && sortOrder === 0;
        const stored = await processAndStoreVehicleImage({
          vehicleId,
          buffer: file.buffer,
          category,
          angleDeg,
          sortOrder,
          isCover,
          blurPlate,
        });
        uploaded.push(stored);
        sortOrder++;
      } catch (err) {
        errors.push({file: file.originalname, error: err instanceof Error ? err.message : 'Upload failed'});
      }
    }

    writeAuditLog({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      actorRole: req.authUser!.role,
      action: 'VEHICLE_IMAGES_UPLOADED',
      entityType: 'Vehicle',
      entityId: vehicleId,
      details: {uploadedCount: uploaded.length, failedCount: errors.length},
      ipAddress: getClientIp(req),
    });

    res.status(uploaded.length > 0 ? 201 : 400).json({uploaded, errors});
  }
);

vehiclesRouter.patch('/:id/images/reorder', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const vehicleId = String(req.params.id);
  const schema = z.object({
    coverImageId: z.string().optional(),
    items: z.array(
      z.object({
        id: z.string(),
        sortOrder: z.number().int().min(0),
        category: z.string().max(32).optional(),
        angleDeg: z.number().int().min(0).max(359).nullable().optional(),
      })
    ),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: 'Invalid image reorder payload'});
    return;
  }

  for (const item of parsed.data.items) {
    db.prepare(
      `UPDATE vehicle_images SET sort_order = ?, category = COALESCE(?, category), angle_deg = ? WHERE id = ? AND vehicle_id = ?`
    ).run(item.sortOrder, item.category || null, item.angleDeg ?? null, item.id, vehicleId);
  }

  if (parsed.data.coverImageId) {
    db.prepare(`UPDATE vehicle_images SET is_cover = 0 WHERE vehicle_id = ?`).run(vehicleId);
    db.prepare(`UPDATE vehicle_images SET is_cover = 1 WHERE id = ? AND vehicle_id = ?`).run(
      parsed.data.coverImageId,
      vehicleId
    );
    const img = db.prepare(`SELECT medium_url FROM vehicle_images WHERE id = ?`).get(parsed.data.coverImageId) as
      | {medium_url: string}
      | undefined;
    if (img) {
      db.prepare(`UPDATE vehicles SET cover_image_url = ?, updated_at = ? WHERE id = ?`).run(
        img.medium_url,
        new Date().toISOString(),
        vehicleId
      );
    }
  }

  syncSpin360FromImages(vehicleId);
  res.json({ok: true});
});

vehiclesRouter.delete('/:id/images/:imageId', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const vehicleId = String(req.params.id);
  const imageId = String(req.params.imageId);
  const img = db
    .prepare(`SELECT id, original_path, medium_url, is_cover FROM vehicle_images WHERE id = ? AND vehicle_id = ?`)
    .get(imageId, vehicleId) as {id: string; original_path: string; medium_url: string; is_cover: number} | undefined;
  if (!img) {
    res.status(404).json({error: 'Image not found'});
    return;
  }

  db.prepare(`DELETE FROM vehicle_images WHERE id = ?`).run(imageId);

  // Remove processed files safely
  const mediaDir = path.resolve(STORAGE_DIRS.media, vehicleId);
  for (const suffix of ['_thumb.webp', '_medium.webp', '_large.webp']) {
    const p = path.resolve(mediaDir, `${imageId}${suffix}`);
    if (p.startsWith(mediaDir + path.sep) && fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }

  if (img.is_cover) {
    const next = db
      .prepare(`SELECT id, medium_url FROM vehicle_images WHERE vehicle_id = ? ORDER BY sort_order ASC LIMIT 1`)
      .get(vehicleId) as {id: string; medium_url: string} | undefined;
    db.prepare(`UPDATE vehicles SET cover_image_url = ? WHERE id = ?`).run(next?.medium_url || '', vehicleId);
    if (next) db.prepare(`UPDATE vehicle_images SET is_cover = 1 WHERE id = ?`).run(next.id);
  }

  syncSpin360FromImages(vehicleId);
  res.json({ok: true});
});

// ---------------------------------------------------------------------------
// 360° Hotspots Management
// ---------------------------------------------------------------------------
vehiclesRouter.post('/:id/spin/hotspots', requireRole('SUPER_ADMIN', 'STAFF'), (req, res) => {
  const vehicleId = String(req.params.id);
  const schema = z.object({
    hotspots: z.array(
      z.object({
        id: z.string(),
        frameIndex: z.number().int().min(0).max(72),
        xPercent: z.number().min(0).max(100),
        yPercent: z.number().min(0).max(100),
        title: z.string().min(1).max(80),
        note: z.string().max(300),
      })
    ),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({error: 'Invalid hotspots format'});
    return;
  }

  const sanitizedHotspots = parsed.data.hotspots.map((h) => ({
    ...h,
    id: sanitizePlainText(h.id, 64),
    title: sanitizePlainText(h.title, 80),
    note: sanitizePlainText(h.note, 300),
  }));

  db.prepare(`UPDATE spin_360 SET hotspots_json = ?, updated_at = ? WHERE vehicle_id = ?`).run(
    JSON.stringify(sanitizedHotspots),
    new Date().toISOString(),
    vehicleId
  );

  res.json({ok: true});
});

// ---------------------------------------------------------------------------
// Publish & Trigger Promo Video Generation Job
// ---------------------------------------------------------------------------
vehiclesRouter.post('/:id/publish', requireRole('SUPER_ADMIN', 'STAFF'), async (req, res) => {
  const vehicleId = String(req.params.id);
  const v = db.prepare(`SELECT id, status FROM vehicles WHERE id = ? AND deleted_at IS NULL`).get(vehicleId) as
    | {id: string; status: string}
    | undefined;
  if (!v) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }

  const templateStyle = (['Clean', 'Bold', 'Cinematic'].includes(String(req.body?.templateStyle))
    ? req.body.templateStyle
    : 'Clean') as VideoTemplateStyle;
  const musicTrackId = req.body?.musicTrackId ? String(req.body.musicTrackId) : 'track-ambient';
  const voiceoverEnabled = Boolean(req.body?.voiceoverEnabled);

  db.prepare(`UPDATE vehicles SET status = 'Processing', updated_at = ? WHERE id = ? AND status = 'Draft'`).run(
    new Date().toISOString(),
    vehicleId
  );

  const jobId = await enqueueVideoGeneration({
    vehicleId,
    templateStyle,
    musicTrackId,
    voiceoverEnabled,
  });

  writeAuditLog({
    actorId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'VEHICLE_MEDIA_JOB_TRIGGERED',
    entityType: 'VideoJob',
    entityId: jobId,
    details: {vehicleId, templateStyle},
    ipAddress: getClientIp(req),
  });

  res.status(202).json({jobId, status: 'Queued'});
});

vehiclesRouter.get('/:id/video-jobs', (req, res) => {
  const vehicleId = String(req.params.id);
  const isAdmin = Boolean(req.authUser && ['SUPER_ADMIN', 'STAFF'].includes(req.authUser.role));
  const v = db
    .prepare(`SELECT id, status FROM vehicles WHERE id = ? AND deleted_at IS NULL`)
    .get(vehicleId) as {id: string; status: string} | undefined;
  if (!v || (!isAdmin && ['Draft', 'Archived'].includes(v.status))) {
    res.status(404).json({error: 'Vehicle not found'});
    return;
  }
  const jobs = db
    .prepare(`SELECT * FROM video_jobs WHERE vehicle_id = ? ORDER BY created_at DESC LIMIT 5`)
    .all(vehicleId);
  const assets = db
    .prepare(`SELECT * FROM video_assets WHERE vehicle_id = ? ORDER BY created_at DESC LIMIT 3`)
    .all(vehicleId);
  res.json({jobs, assets});
});
