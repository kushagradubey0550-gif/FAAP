import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env';
import { storageCallsHeader } from './services/storage/storageCalls';
import * as pages from './controllers/pageController';
import * as share from './controllers/shareController';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { apiLimiter } from './middleware/rateLimit';
import { apiRouter } from './routes';
import { mediaRouter } from './routes/media';

/** Builds the Express app (no DB connection / listen — server.ts and tests do that). */
export function createApp() {
  const app = express();
  if (env.TRUST_PROXY) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Images are loaded cross-origin by the admin panel, so allow cross-origin resource loads.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      // Native apps send no Origin header; browsers must be on the allowlist.
      origin: (origin, cb) => cb(null, !origin || env.corsOrigins.includes(origin)),
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(storageCallsHeader);
  if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'));

  app.get('/health', (_req, res) => {
    res.json({ success: true, data: { status: 'ok', app: env.APP_NAME } });
  });
  if (env.STORAGE_DRIVER === 'local') app.use('/media', mediaRouter);
  // Share links (link previews + "open in the app"), outside /api.
  app.get('/s/series/:id', share.seriesPage);
  app.get('/s/read/:id', share.episodePage('read'));
  app.get('/s/watch/:id', share.episodePage('watch'));
  // Public Terms / Privacy / About / Contact (Play Store listing links here).
  app.get('/p/:key', pages.publicPage);
  app.use('/api', apiLimiter, apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
