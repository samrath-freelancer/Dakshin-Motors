# Dakshin Motors — Pre-Owned Motorcycle & Scooter Platform

Production-ready web platform for buying and selling inspected used motorcycles and scooters in India, featuring automated FFmpeg promo video generation (horizontal + vertical Reels + HLS), an interactive 360° walk-around viewer with mobile PWA capture mode, RBAC/MFA authentication, Resend transactional emails, and DPDP Act 2023 compliance.

## Quick Setup (Local / Dev)

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`. On first launch, click **Claim Admin** in the header to create your initial Super Admin account and scan the mandatory TOTP authenticator QR code.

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
- **Database**: Embedded SQLite (`storage/dakshin.db`) for zero-config execution and `prisma/schema.prisma` for multi-container PostgreSQL deployments via `docker-compose.yml`.

## Client Handover Checklist

1. Claim Admin & enroll TOTP MFA, and rotate `SESSION_SECRET` and `FIELD_ENCRYPTION_KEY`.
2. Open **Dealer Console → Settings** to set Business Name, Brand Accent Colour, Showroom Phone, WhatsApp number, and DPDP Grievance Officer contact.
3. Add `RESEND_API_KEY` + verified `EMAIL_FROM` for live buyer OTP & lead alert delivery.
