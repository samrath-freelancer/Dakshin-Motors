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
  EMAIL_FROM: z.string().default('noreply@dakshinmotors.in'),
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

const ephemeralSessionKey = crypto.randomBytes(32).toString('hex');
const ephemeralFieldKey = crypto.randomBytes(32).toString('hex');

export const env = {
  ...raw,
  SESSION_SECRET: raw.SESSION_SECRET && raw.SESSION_SECRET.length >= 32 ? raw.SESSION_SECRET : ephemeralSessionKey,
  FIELD_ENCRYPTION_KEY_BUF:
    raw.FIELD_ENCRYPTION_KEY && /^[0-9a-fA-F]{64}$/.test(raw.FIELD_ENCRYPTION_KEY)
      ? Buffer.from(raw.FIELD_ENCRYPTION_KEY, 'hex')
      : crypto.createHash('sha256').update(raw.FIELD_ENCRYPTION_KEY || ephemeralFieldKey).digest(),
  ADMIN_SETUP_TOKEN: raw.ADMIN_SETUP_TOKEN?.trim() || '',
};
