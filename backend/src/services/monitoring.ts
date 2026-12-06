/**
 * Crash reporting with Sentry (free Developer plan). Off unless SENTRY_DSN is set.
 * Only unexpected errors (HTTP 5xx, crashes) are sent, without request bodies, cookies,
 * IP addresses or secret headers.
 */
import * as Sentry from '@sentry/node';
import type { Request } from 'express';
import { env } from '../config/env';

const SECRET_HEADERS = ['authorization', 'cookie', 'x-ingest-key', 'x-cron-secret'];
let enabled = false;

export function initMonitoring() {
  if (!env.SENTRY_DSN || env.isTest) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    release: `fap-backend@${process.env.npm_package_version ?? 'dev'}`,
    tracesSampleRate: 0,
    // Collect as little as possible: no user info, bodies, cookies, query strings or DB data.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ['user-agent', 'content-type'] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
    },
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.query_string;
        for (const h of Object.keys(event.request.headers ?? {})) {
          if (SECRET_HEADERS.includes(h.toLowerCase())) delete event.request.headers![h];
        }
      }
      delete event.user;
      return event;
    },
  });
  enabled = true;
  console.log('[monitoring] Sentry crash reporting is on');
}

/** Reports an unexpected error (no-op when Sentry is off). */
export function captureError(err: unknown, req?: Request) {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (req) scope.setTag('route', `${req.method} ${req.route?.path ?? req.path}`);
    Sentry.captureException(err);
  });
}
