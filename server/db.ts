import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
const DB_PATH = path.join(STORAGE_ROOT, 'dakshin.db');

fs.mkdirSync(STORAGE_ROOT, {recursive: true});
fs.mkdirSync(path.join(STORAGE_ROOT, 'originals'), {recursive: true});
fs.mkdirSync(path.join(STORAGE_ROOT, 'media'), {recursive: true});
fs.mkdirSync(path.join(STORAGE_ROOT, 'videos'), {recursive: true});
fs.mkdirSync(path.join(STORAGE_ROOT, 'tmp'), {recursive: true});

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    phone_enc TEXT DEFAULT '',
    role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'STAFF', 'BUYER')),
    password_hash TEXT NOT NULL,
    email_verified INTEGER NOT NULL DEFAULT 0,
    phone_verified INTEGER NOT NULL DEFAULT 0,
    mfa_enabled INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT UNIQUE NOT NULL,
    user_agent TEXT DEFAULT '',
    ip_address TEXT DEFAULT '',
    mfa_verified INTEGER NOT NULL DEFAULT 0,
    last_active_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS verification_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('EMAIL_VERIFY', 'PASSWORD_RESET', 'PHONE_OTP')),
    token_hash TEXT NOT NULL,
    target TEXT DEFAULT '',
    expires_at TEXT NOT NULL,
    used_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mfa_secrets (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    secret_enc TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS backup_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at TEXT DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS branches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    address TEXT NOT NULL,
    phone TEXT NOT NULL,
    lat REAL DEFAULT 12.9716,
    lng REAL DEFAULT 77.5946,
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS vehicles (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    brand TEXT NOT NULL,
    model TEXT NOT NULL,
    variant TEXT NOT NULL,
    year INTEGER NOT NULL,
    reg_year INTEGER NOT NULL,
    km_driven INTEGER NOT NULL,
    fuel TEXT NOT NULL CHECK (fuel IN ('Petrol', 'Electric')),
    engine_cc INTEGER NOT NULL,
    color TEXT NOT NULL,
    owner_count INTEGER NOT NULL DEFAULT 1,
    reg_state TEXT NOT NULL,
    rto_code TEXT NOT NULL,
    insurance_type TEXT NOT NULL,
    insurance_valid_until TEXT DEFAULT '',
    rc_available INTEGER NOT NULL DEFAULT 1,
    service_history TEXT DEFAULT 'Full Authorized Service History',
    accident_free INTEGER NOT NULL DEFAULT 1,
    condition_grade TEXT NOT NULL CHECK (condition_grade IN ('A', 'B', 'C')),
    asking_price INTEGER NOT NULL,
    negotiable INTEGER NOT NULL DEFAULT 1,
    branch_id TEXT REFERENCES branches(id),
    location_city TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Draft', 'Processing', 'Live', 'Reserved', 'Sold', 'Archived')),
    description TEXT NOT NULL,
    highlights_json TEXT NOT NULL DEFAULT '[]',
    inspection_json TEXT NOT NULL DEFAULT '{}',
    cover_image_url TEXT DEFAULT '',
    plate_blur_enabled INTEGER NOT NULL DEFAULT 1,
    views_count INTEGER NOT NULL DEFAULT 0,
    video_plays_count INTEGER NOT NULL DEFAULT 0,
    spin_interactions_count INTEGER NOT NULL DEFAULT 0,
    created_by TEXT REFERENCES users(id),
    sold_at TEXT DEFAULT NULL,
    deleted_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_vehicles_brand ON vehicles(brand);
  CREATE INDEX IF NOT EXISTS idx_vehicles_model ON vehicles(model);
  CREATE INDEX IF NOT EXISTS idx_vehicles_price ON vehicles(asking_price);
  CREATE INDEX IF NOT EXISTS idx_vehicles_status ON vehicles(status);
  CREATE INDEX IF NOT EXISTS idx_vehicles_created_at ON vehicles(created_at);

  CREATE TABLE IF NOT EXISTS vehicle_images (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    original_path TEXT NOT NULL,
    thumb_url TEXT NOT NULL,
    medium_url TEXT NOT NULL,
    large_url TEXT NOT NULL,
    category TEXT NOT NULL,
    angle_deg INTEGER DEFAULT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_cover INTEGER NOT NULL DEFAULT 0,
    plate_blurred INTEGER NOT NULL DEFAULT 0,
    width INTEGER DEFAULT 0,
    height INTEGER DEFAULT 0,
    size_bytes INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_vehicle_images_vid ON vehicle_images(vehicle_id, sort_order);

  CREATE TABLE IF NOT EXISTS spin_360 (
    vehicle_id TEXT PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK (mode IN ('SPIN_360', 'PHOTO_TOUR')),
    frame_urls_json TEXT NOT NULL DEFAULT '[]',
    thumb_urls_json TEXT NOT NULL DEFAULT '[]',
    hotspots_json TEXT NOT NULL DEFAULT '[]',
    coverage_score INTEGER NOT NULL DEFAULT 0,
    gaps_warning TEXT DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS music_tracks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    mood TEXT NOT NULL,
    duration_sec INTEGER NOT NULL DEFAULT 30,
    file_path TEXT DEFAULT '',
    is_silent INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS video_jobs (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    template_style TEXT NOT NULL CHECK (template_style IN ('Clean', 'Bold', 'Cinematic')),
    music_track_id TEXT REFERENCES music_tracks(id),
    voiceover_enabled INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('Queued', 'Processing', 'Ready', 'Failed')),
    progress INTEGER NOT NULL DEFAULT 0,
    error_message TEXT DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS video_assets (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    job_id TEXT NOT NULL REFERENCES video_jobs(id) ON DELETE CASCADE,
    template_style TEXT NOT NULL,
    vertical_mp4_url TEXT NOT NULL,
    horizontal_mp4_url TEXT NOT NULL,
    poster_url TEXT NOT NULL,
    hls_manifest_url TEXT DEFAULT '',
    transcript TEXT NOT NULL DEFAULT '',
    duration_sec INTEGER NOT NULL DEFAULT 24,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS enquiries (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    buyer_name TEXT NOT NULL,
    buyer_email TEXT NOT NULL,
    buyer_phone_enc TEXT NOT NULL,
    message TEXT NOT NULL,
    offer_price INTEGER DEFAULT NULL,
    pipeline_status TEXT NOT NULL CHECK (pipeline_status IN ('New', 'Contacted', 'Visit scheduled', 'Negotiating', 'Won', 'Lost')),
    assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT DEFAULT '',
    follow_up_at TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS test_rides (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    branch_id TEXT REFERENCES branches(id),
    preferred_date TEXT NOT NULL,
    preferred_slot TEXT NOT NULL,
    buyer_phone_enc TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Requested', 'Confirmed', 'Completed', 'Cancelled')),
    token_booking_status TEXT DEFAULT 'None',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS trade_in_leads (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    owner_name TEXT NOT NULL,
    owner_email TEXT NOT NULL,
    owner_phone_enc TEXT NOT NULL,
    brand TEXT NOT NULL,
    model TEXT NOT NULL,
    year INTEGER NOT NULL,
    km_driven INTEGER NOT NULL,
    reg_city TEXT NOT NULL,
    expected_price INTEGER NOT NULL,
    condition_notes TEXT DEFAULT '',
    photo_urls_json TEXT NOT NULL DEFAULT '[]',
    pipeline_status TEXT NOT NULL CHECK (pipeline_status IN ('New', 'Contacted', 'Visit scheduled', 'Negotiating', 'Won', 'Lost')),
    assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    staff_notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS wishlists (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, vehicle_id)
  );

  CREATE TABLE IF NOT EXISTS compare_lists (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, vehicle_id)
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    actor_email TEXT DEFAULT '',
    actor_role TEXT DEFAULT '',
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}',
    ip_address TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    audience TEXT NOT NULL CHECK (audience IN ('ADMIN', 'BUYER')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    link TEXT DEFAULT '',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS consent_records (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    session_key TEXT DEFAULT '',
    purpose TEXT NOT NULL,
    granted INTEGER NOT NULL,
    ip_address TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS data_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_type TEXT NOT NULL CHECK (request_type IN ('EXPORT', 'DELETE')),
    status TEXT NOT NULL CHECK (status IN ('Completed', 'Pending')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS analytics_events (
    id TEXT PRIMARY KEY,
    vehicle_id TEXT REFERENCES vehicles(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    source TEXT DEFAULT 'direct',
    session_key TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

export const STORAGE_DIRS = {
  root: STORAGE_ROOT,
  originals: path.join(STORAGE_ROOT, 'originals'),
  media: path.join(STORAGE_ROOT, 'media'),
  videos: path.join(STORAGE_ROOT, 'videos'),
  tmp: path.join(STORAGE_ROOT, 'tmp'),
};
