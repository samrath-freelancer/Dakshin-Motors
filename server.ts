import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import {attachAuth, getClientIp, verifyCsrf} from './server/authMiddleware.ts';
import {db, STORAGE_DIRS} from './server/db.ts';
import {env} from './server/env.ts';
import {logger} from './server/logger.ts';
import {adminRouter} from './server/routes/admin.ts';
import {authRouter} from './server/routes/auth.ts';
import {leadsRouter} from './server/routes/leads.ts';
import {vehiclesRouter} from './server/routes/vehicles.ts';
import {checkRateLimit} from './server/security.ts';
import {ensureSeedData} from './server/seed.ts';

// Node terminates the process on an unhandled rejection, which turns any stray
// async error (a failed email, a DB edge case) into a full-service outage. Log it
// and keep serving instead.
process.on('unhandledRejection', (reason) => {
  logger.error(
    {err: reason instanceof Error ? reason.message : String(reason), stack: reason instanceof Error ? reason.stack : undefined},
    'Unhandled promise rejection'
  );
});

function isAllowedOrigin(origin: string, req: express.Request): boolean {
  try {
    const parsed = new URL(origin);
    const reqHost = ((req.headers['x-forwarded-host'] as string) || req.headers.host || '').split(',')[0].trim();
    if (reqHost && parsed.host === reqHost) return true;
    const configured = [env.APP_URL, ...env.ALLOWED_ORIGINS.split(',')]
      .map((s) => s.trim())
      .filter((s) => s && s !== 'MY_APP_URL');
    for (const entry of configured) {
      try {
        if (new URL(entry).origin === parsed.origin) return true;
      } catch {
        // ignore invalid configured origin
      }
    }
    if (env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function createApp() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  let seedStatus: 'pending' | 'ready' | 'failed' = 'pending';
  let seedError: string | null = null;

  // Block direct access to environment files, source folders, storage DB/originals, and infra configs
  app.use((req, res, next) => {
    if (
      /^\/(\.env|\.git|storage\/|server\/|tests\/|package(-lock)?\.json|bun\.lock|Dockerfile|render\.yaml|Caddyfile|tsconfig\.json|docker-compose\.yml)/i.test(
        req.path
      )
    ) {
      res.status(404).json({error: 'Not found'});
      return;
    }
    next();
  });

  // Security headers (preserve iframe compatibility for embedded preview while hardening CSP & content sniffing)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; form-action 'self'"
    );
    if (env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    }
    next();
  });

  // Strict CORS middleware for API endpoints (no wildcard * on authenticated APIs)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      if (!isAllowedOrigin(origin, req)) {
        res.status(403).json({error: 'Origin not allowed'});
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Global sliding-window rate limiter on API endpoints (excludes healthcheck)
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    const ip = getClientIp(req);
    const limit = ['GET', 'HEAD'].includes(req.method) ? 240 : 120;
    const rl = checkRateLimit(`api:${req.method === 'GET' ? 'read' : 'write'}:${ip}`, limit, 60 * 1000);
    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(rl.remaining));
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({error: 'Too many requests. Please slow down and try again shortly.'});
      return;
    }
    next();
  });

  app.use(express.json({limit: '2mb'}));
  app.use(attachAuth);
  app.use('/api', verifyCsrf);

  // API responses are always fresh; prevents browsers/proxies caching stale JSON.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Serve processed public media renditions, studio assets & videos (originals directory is NEVER exposed)
  app.use('/media', express.static(STORAGE_DIRS.media, {maxAge: '7d'}));
  app.use('/videos', express.static(STORAGE_DIRS.videos, {maxAge: '7d'}));
  app.use('/src/assets', express.static(path.resolve(process.cwd(), 'src/assets'), {maxAge: '7d'}));

  // Healthcheck (never blocks on seeding)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      seeded: seedStatus === 'ready',
      seedStatus,
      seedError,
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // Start seeding immediately, but do NOT block the HTTP listener on it. Seed data
  // (demo inventory, media renditions) can take a while on small free-tier CPUs, and
  // Render/Caddy health checks must receive a 200 as soon as the port is open.
  const seedReady = ensureSeedData()
    .then(() => {
      seedStatus = 'ready';
    })
    .catch((err) => {
      seedStatus = 'failed';
      seedError = err instanceof Error ? err.message : String(err);
      logger.error({err}, 'Seed data failed; continuing with whatever data exists');
    });

  // Data/auth routes wait for the (usually fast) seed pass; /api/health stays instant.
  app.use('/api/v1', async (_req, res, next) => {
    try {
      await seedReady;
    } catch {
      // already logged
    }
    // Never serve a misleading "0 vehicles" page when initialisation actually failed.
    if (seedStatus === 'failed') {
      const catalogueCount = (db.prepare(`SELECT COUNT(*) as c FROM vehicles WHERE deleted_at IS NULL`).get() as {c: number}).c;
      if (catalogueCount === 0) {
        res.setHeader('Retry-After', '10');
        res.status(503).json({error: 'The catalogue is still initialising. Please retry in a few seconds.'});
        return;
      }
    }
    next();
  });

  // Versioned API v1
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/vehicles', vehiclesRouter);
  app.use('/api/v1', leadsRouter);
  app.use('/api/v1', adminRouter);

  // SEO robots.txt & dynamic sitemap.xml
  app.get('/robots.txt', (req, res) => {
    const base = `${req.protocol}://${req.get('host')}`;
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nSitemap: ${base}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', (req, res) => {
    const base = `${req.protocol}://${req.get('host')}`;
    const slugs = db
      .prepare(`SELECT slug, updated_at FROM vehicles WHERE deleted_at IS NULL AND status IN ('Live', 'Reserved', 'Sold')`)
      .all() as Array<{slug: string; updated_at: string}>;
    const urls = [
      `<url><loc>${base}/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`,
      `<url><loc>${base}/inventory</loc><changefreq>daily</changefreq><priority>0.9</priority></url>`,
      ...slugs.map(
        (s) =>
          `<url><loc>${base}/bikes/${s.slug}</loc><lastmod>${s.updated_at.slice(0, 10)}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`
      ),
    ];
    res
      .type('application/xml')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`);
  });

  // Safe JSON error handler (no stack traces to clients)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    logger.error({err: err.message}, 'Unhandled server error');
    res.status(500).json({error: 'An unexpected error occurred. Please try again.'});
  });

  // Vite dev middleware or production static assets
  if (env.NODE_ENV !== 'production') {
    // Loaded lazily so production containers do not pay Vite's memory/startup cost.
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        ws: {server: httpServer},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/media/') ||
        req.path.startsWith('/videos/') ||
        req.path.startsWith('/src/assets/')
      ) {
        res.status(404).json({error: 'Not found'});
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return {app, httpServer};
}

const entryBase = process.argv[1] ? path.basename(process.argv[1]) : '';
if (entryBase === 'server.ts' || entryBase === 'server.js') {
  createApp()
    .then(({httpServer}) => {
      httpServer.listen(env.PORT, '0.0.0.0', () => {
        logger.info({port: env.PORT, mode: env.NODE_ENV}, 'Dakshin Motors server running');
      });
    })
    .catch((err) => {
      logger.error({err}, 'Failed to start server');
      process.exit(1);
    });
}
