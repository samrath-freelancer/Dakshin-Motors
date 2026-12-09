# Dakshin Motors — Pre-Owned Motorcycle & Scooter Platform

Production-ready web platform for buying and selling inspected used motorcycles and scooters in India, featuring automated FFmpeg promo video generation (horizontal + vertical Reels + HLS), an interactive 360° walk-around viewer with mobile PWA capture mode, RBAC/MFA authentication, Resend transactional emails, and DPDP Act 2023 compliance.

## Quick Setup (Local / Dev)

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`.

By default the first boot seeds a demo catalogue **and** a demo Super Admin:
`admin@dakshinmotors.in` / `DakshinAdmin2026!`. Change it immediately in
**Dealer Console → Settings**, or set `SEED_ADMIN_EMAIL` + `SEED_ADMIN_PASSWORD`
before the first run. To use the in-app **Claim Admin** flow instead, set
`SEED_ADMIN=false` (recommended on public deployments, together with `ADMIN_SETUP_TOKEN`).

## Environment Variables

| Variable | Required | Where to Get / How to Generate | Purpose |
| :--- | :--- | :--- | :--- |
| `SESSION_SECRET` | Prod | Run `openssl rand -hex 32` | HMAC token signing |
| `FIELD_ENCRYPTION_KEY` | Prod | Run `openssl rand -hex 32` | 64-char hex key for AES-256-GCM PII encryption |
| `APP_URL` | Prod | Your live URL (e.g. `https://yourdomain.com`) | Password reset links & SEO URLs |
| `APP_DOMAIN` | Docker | Your domain (e.g. `yourdomain.com`) | Used by `Caddyfile` for automatic HTTPS |
| `RESEND_API_KEY` | Optional | [Resend.com](https://resend.com) → API Keys (Free: 3,000 emails/mo) | Live email verification OTPs, password resets & lead alerts |
| `EMAIL_FROM` | Optional | Verified sender domain in Resend (e.g. `noreply@yourdomain.com`) | Sender address for transactional emails |
| `ADMIN_SETUP_TOKEN` | Optional | Choose a one-time setup secret | Locks first-run **Claim Admin** on public deploys (disabled once claimed) |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Optional | Set your own values | Credentials for the demo admin seeded on first boot. Override on any public deploy. |
| `SEED_ADMIN` | Optional | `true` / `false` | Set `false` to skip seeding an admin and use the **Claim Admin** flow. |
| `RAZORPAY_KEY_ID` / `SECRET` | Optional | [Razorpay Dashboard](https://dashboard.razorpay.com) | Feature-flagged refundable booking token |

## Recommended Production Deployment (Free Hosting + Custom `.com`)

Because this platform runs Node.js + Express, renders videos with **FFmpeg**, and saves photos/videos to `/app/storage`, **Oracle Cloud Always Free Tier** (up to 4 ARM vCPUs, 24 GB RAM, 200 GB persistent disk) is the #1 recommended zero-cost option:

1. **Domain**: Register a `.com` domain at **Cloudflare Registrar** or **Porkbun** (~$10/year; `.com` domains are never permanently free, though free subdomains like `yourapp.onrender.com` work at $0). Point an `A` DNS record to your Oracle VM public IP.
2. **Deploy via Docker Compose + Caddy Auto-SSL**:
   ```bash
   cp .env.example .env
   # Set SESSION_SECRET, FIELD_ENCRYPTION_KEY, APP_URL, APP_DOMAIN, and RESEND_API_KEY in .env
   docker compose up -d --build
   ```
   Caddy automatically provisions and renews free Let's Encrypt HTTPS certificates via `Caddyfile`.

### Alternative: 1-Click Render Deploy (`render.yaml`)
Push this repo to GitHub and create a **Blueprint** on [Render.com](https://render.com) using the included `render.yaml` (`Dockerfile` runtime + `/api/health` checks), add `RESEND_API_KEY` and `APP_URL`, and connect your custom `.com` domain under **Settings → Custom Domains**. *(Note: Render's free tier uses ephemeral disk; attach a persistent disk or external S3/R2 storage for long-term uploads.)*

## Architecture Overview

- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 + VitePWA (`/src`).
- **Backend API (`/api/v1`)**: Express (`server.ts`) with Zod validation, sliding-window rate limiting, RBAC middleware, Resend emailer (`server/mailer.ts`), and OpenAPI 3.1 spec at `/api/v1/openapi.json`.
- **Media Worker (`server/mediaWorker.ts`)**: `sharp` for EXIF GPS stripping, auto-rotation, number-plate blurring, and 400/1200/2400px WebP renditions; `ffmpeg` for 24s horizontal (`16:9`), vertical (`9:16`), and HLS promo videos across `Clean`, `Bold`, and `Cinematic` templates behind a `VideoProvider` interface.
- **Database**: Embedded SQLite (`storage/dakshin.db`, Node's built-in `node:sqlite`) for zero-config execution. `prisma/schema.prisma` documents the equivalent relational model for a future PostgreSQL migration; the `postgres`/`redis` services in `docker-compose.yml` are **not wired into the running server** today and can be omitted for a low-footprint deployment.
- **Generated media**: pre-rendered demo renditions live in `storage/media` and are copied into the Docker image, so a cold container starts serving in under a second instead of re-running hundreds of `sharp` jobs. Mutable runtime state (`dakshin.db`, uploads, videos) is excluded from the image.

## Deployment Troubleshooting (Render / VPS)

- **`502 Bad Gateway` / health check failing** — the container is not answering on `$PORT`. The server now binds the port before seeding, and `/api/health` responds immediately. Check the service logs for a crash (most commonly a Node version that cannot execute `.ts`). The included `Dockerfile` uses `node:24-alpine`, which supports TypeScript type-stripping and `node:sqlite` out of the box.
- **Slow first load / repeated cold starts** — Render's free plan has an ephemeral filesystem and sleeps after ~15 minutes. The demo catalogue re-seeds on each boot (fast, because media ships in the image), but user data is not durable. Attach a persistent disk (paid plan) mounted at `/app/storage`, or move to PostgreSQL + object storage for production.
- **Emails not arriving** - without `RESEND_API_KEY` the app runs in preview mode; in production the OTP/reset token is NOT returned to the browser, so configure Resend for real signup/reset emails.
- **Repeated restarts / service dies after a minute** - the usual cause on a 512 MB instance is FFmpeg promo-video rendering. `SEED_VIDEO` is off by default in production and video jobs are refused when the container has less than `MIN_VIDEO_MEMORY_MB` (default 700 MB). Run video generation on a larger plan; the rest of the site keeps working.
- **Stale/empty data across restarts** - the free plan wipes `storage/` on every deploy/restart, so listings and enquiries are re-seeded. This is platform behaviour, not a bug. Use a paid persistent disk (`/app/storage`) or Postgres for durable data.
- **Cold-start 502s** - `GET /api/health` returns immediately and includes `seeded`, `seedStatus`, `seedError` and `uptimeSec` to help diagnose boot state. The included `.github/workflows/keepalive.yml` pings the service every 10 minutes so the free instance stays warm (uses ~750 instance-hours/month).
- **Admin login fails** - the seeded account is `admin@dakshinmotors.in` / `DakshinAdmin2026!` unless you set `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (or `SEED_ADMIN=false`). If the catalogue is empty and login fails, the previous boot aborted before seeding; restart the service and check `/api/health` for `seedStatus`/`seedError`.

## Client Handover Checklist

1. Claim Admin & enroll TOTP MFA, and rotate `SESSION_SECRET` and `FIELD_ENCRYPTION_KEY`.
2. Open **Dealer Console → Settings** to set Business Name, Brand Accent Colour, Showroom Phone, WhatsApp number, and DPDP Grievance Officer contact.
3. Add `RESEND_API_KEY` + verified `EMAIL_FROM` for live buyer OTP & lead alert delivery.
