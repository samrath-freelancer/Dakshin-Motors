import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import {createServer as createViteServer} from 'vite';
import {attachAuth, verifyCsrf} from './server/authMiddleware.ts';
import {db, STORAGE_DIRS} from './server/db.ts';
import {env} from './server/env.ts';
import {logger} from './server/logger.ts';
import {adminRouter} from './server/routes/admin.ts';
import {authRouter} from './server/routes/auth.ts';
import {leadsRouter} from './server/routes/leads.ts';
import {vehiclesRouter} from './server/routes/vehicles.ts';
import {ensureSeedData} from './server/seed.ts';

export async function createApp() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    }
    next();
  });

  app.use(express.json({limit: '2mb'}));
  app.use(attachAuth);
  app.use('/api', verifyCsrf);

  // Serve processed public media renditions, studio assets & videos (originals directory is NEVER exposed)
  app.use('/media', express.static(STORAGE_DIRS.media, {maxAge: '7d'}));
  app.use('/videos', express.static(STORAGE_DIRS.videos, {maxAge: '7d'}));
  app.use('/src/assets', express.static(path.resolve(process.cwd(), 'src/assets'), {maxAge: '7d'}));

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({status: 'ok', timestamp: new Date().toISOString()});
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
  ensureSeedData()
    .then(() => createApp())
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
