import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {env} from './env.ts';

// ---------------------------------------------------------------------------
// Password hashing (scrypt with 64 MB memory cost: N=65536, r=8, p=1)
// ---------------------------------------------------------------------------
const SCRYPT_N = 65536;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 128 * 1024 * 1024;
const KEY_LEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LEN, {N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM}, (err, buf) => {
      if (err) reject(err);
      else resolve(buf);
    });
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || !salt || !expectedHex) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expectedBuf.length, {N, r, p, maxmem: SCRYPT_MAXMEM}, (err, buf) => {
      if (err) reject(err);
      else resolve(buf);
    });
  });
  return expectedBuf.length === derived.length && crypto.timingSafeEqual(expectedBuf, derived);
}

// ---------------------------------------------------------------------------
// HIBP k-anonymity breached password check (fixed HTTPS allowlisted host)
// ---------------------------------------------------------------------------
export async function checkBreachedPassword(password: string): Promise<{breached: boolean; count: number}> {
  const sha1 = crypto.createHash('sha1').update(password).digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: {'Add-Padding': 'true', 'User-Agent': 'DakshinMotorsSecurityCheck/1.0'},
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return {breached: false, count: 0};
    const body = await res.text();
    for (const line of body.split('\n')) {
      const [hashSuffix, countStr] = line.trim().split(':');
      if (hashSuffix === suffix) {
        return {breached: true, count: Number(countStr || 1)};
      }
    }
    return {breached: false, count: 0};
  } catch {
    // Graceful fallback in offline/hermetic environments
    return {breached: false, count: 0};
  }
}

// ---------------------------------------------------------------------------
// AES-256-GCM field-level encryption for PII at rest (phone, address, docs)
// ---------------------------------------------------------------------------
export function encryptField(plaintext: string | null | undefined): string {
  if (!plaintext) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', env.FIELD_ENCRYPTION_KEY_BUF, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptField(ciphertext: string | null | undefined): string {
  if (!ciphertext) return '';
  if (!ciphertext.startsWith('v1:')) return ciphertext;
  try {
    const [, ivHex, tagHex, ctHex] = ciphertext.split(':');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      env.FIELD_ENCRYPTION_KEY_BUF,
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '[Protected]';
  }
}

export function maskPhone(phone: string): string {
  const clean = phone.replace(/\s+/g, '');
  if (clean.length < 4) return '****';
  return `${clean.slice(0, 3)}••••${clean.slice(-3)}`;
}

// ---------------------------------------------------------------------------
// Hashing tokens & random IDs
// ---------------------------------------------------------------------------
export function hashToken(token: string): string {
  return crypto.createHmac('sha256', env.SESSION_SECRET).update(token).digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function constantTimeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ---------------------------------------------------------------------------
// RFC 6238 TOTP (Authenticator App MFA) + Backup Codes
// ---------------------------------------------------------------------------
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(): string {
  const bytes = crypto.randomBytes(20);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32ToBuffer(base32: string): Buffer {
  const cleaned = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpCode(secret: string, counterOffset = 0): string {
  const key = base32ToBuffer(secret);
  const step = Math.floor(Date.now() / 1000 / 30) + counterOffset;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    if (constantTimeCompare(generateTotpCode(secret, offset), clean)) {
      return true;
    }
  }
  return false;
}

export async function generateTotpQrDataUrl(email: string, secret: string, issuer = 'Dakshin Motors'): Promise<string> {
  const otpauth = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  return QRCode.toDataURL(otpauth, {width: 220, margin: 1});
}

export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

// ---------------------------------------------------------------------------
// Sliding-window Rate Limiter + Progressive Lockout
// ---------------------------------------------------------------------------
interface RateRecord {
  hits: number[];
  lockedUntil?: number;
}
const rateBuckets = new Map<string, RateRecord>();

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): {allowed: boolean; remaining: number; retryAfterSec: number} {
  const now = Date.now();
  const rec = rateBuckets.get(key) || {hits: []};
  if (rec.lockedUntil && rec.lockedUntil > now) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000),
    };
  }
  rec.hits = rec.hits.filter((ts) => now - ts < windowMs);
  if (rec.hits.length >= maxRequests) {
    rateBuckets.set(key, rec);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.ceil((rec.hits[0] + windowMs - now) / 1000),
    };
  }
  rec.hits.push(now);
  rateBuckets.set(key, rec);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - rec.hits.length),
    retryAfterSec: 0,
  };
}

export function recordAuthFailure(key: string): {locked: boolean; delayMs: number; lockMinutes: number} {
  const now = Date.now();
  const failKey = `authfail:${key}`;
  const rec = rateBuckets.get(failKey) || {hits: []};
  rec.hits = rec.hits.filter((ts) => now - ts < 15 * 60 * 1000);
  rec.hits.push(now);
  const failures = rec.hits.length;
  let lockMinutes = 0;
  if (failures >= 7) {
    lockMinutes = 15;
    rec.lockedUntil = now + lockMinutes * 60 * 1000;
  }
  rateBuckets.set(failKey, rec);
  const delayMs = Math.min(2000, failures * 200);
  return {locked: lockMinutes > 0, delayMs, lockMinutes};
}

export function clearAuthFailures(key: string): void {
  rateBuckets.delete(`authfail:${key}`);
}

export function isAuthLocked(key: string): {locked: boolean; retryAfterSec: number} {
  const rec = rateBuckets.get(`authfail:${key}`);
  if (!rec?.lockedUntil) return {locked: false, retryAfterSec: 0};
  const now = Date.now();
  if (rec.lockedUntil > now) {
    return {locked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000)};
  }
  return {locked: false, retryAfterSec: 0};
}

// ---------------------------------------------------------------------------
// Magic-Byte Verification for Uploaded Images (JPEG, PNG, WEBP, HEIC/HEIF)
// ---------------------------------------------------------------------------
export type DetectedImageType = 'jpeg' | 'png' | 'webp' | 'heic';

export function detectImageMagicBytes(buf: Buffer): DetectedImageType | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  // HEIC / HEIF / AVIF ISO BMFF ftyp box
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) {
      return 'heic';
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Input Sanitization & Safe URL Check
// ---------------------------------------------------------------------------
export function sanitizePlainText(input: string, maxLen = 4000): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<[^>]*>/g, '')
    .trim()
    .slice(0, maxLen);
}

export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
