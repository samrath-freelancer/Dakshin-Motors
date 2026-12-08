import crypto from 'node:crypto';
import {z} from 'zod';
import 'dotenv/config';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_URL: z.string().optional().default('http://localhost:3000'),
  ALLOWED_ORIGINS: z.string().optional().default(''),
  SESSION_SECRET: z.string().optional(),
  FIELD_ENCRYPTION_KEY: z.string().optional(),
  ADMIN_SETUP_TOKEN: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Dakshin Motors <onboarding@resend.dev>'),
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  if (process.env.NODE_ENV === 'production') {
    console.error('Invalid environment configuration.');
  } else {
    console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  }
  process.exit(1);
}

const raw = parsed.data;

import fs from 'node:fs';
import path from 'node:path';

function getOrCreateLocalKey(filename: string): string {
  const storageDir = path.resolve(process.cwd(), 'storage');
  try {
    fs.mkdirSync(storageDir, {recursive: true});
    const keyFile = path.join(storageDir, filename);
    if (fs.existsSync(keyFile)) {
      const stored = fs.readFileSync(keyFile, 'utf8').trim();
      if (stored.length >= 32) return stored;
    }
    const fresh = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, fresh, 'utf8');
    return fresh;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const persistentSessionKey = getOrCreateLocalKey('.session_secret');
const persistentFieldKey = getOrCreateLocalKey('.field_encryption_key');

export const env = {
  ...raw,
  SESSION_SECRET: raw.SESSION_SECRET && raw.SESSION_SECRET.length >= 32 ? raw.SESSION_SECRET : persistentSessionKey,
  FIELD_ENCRYPTION_KEY_BUF:
    raw.FIELD_ENCRYPTION_KEY && /^[0-9a-fA-F]{64}$/.test(raw.FIELD_ENCRYPTION_KEY)
      ? Buffer.from(raw.FIELD_ENCRYPTION_KEY, 'hex')
      : crypto.createHash('sha256').update(raw.FIELD_ENCRYPTION_KEY || persistentFieldKey).digest(),
  ADMIN_SETUP_TOKEN: raw.ADMIN_SETUP_TOKEN?.trim() || '',
};
