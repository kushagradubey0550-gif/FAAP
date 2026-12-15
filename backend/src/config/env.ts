/**
 * Central, validated environment configuration.
 * Every other module reads config from here — never from process.env directly.
 */
import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

dotenv.config({ quiet: true });

// Treat empty strings in .env (e.g. `S3_ENDPOINT=`) as "not set".
const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ''));

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? def : v === 'true' || v === '1'));
const int = (def: number) => z.coerce.number().int().positive().default(def);

/** `s3.us-east-005.backblazeb2.com` → `https://s3.us-east-005.backblazeb2.com` (B2 shows endpoints without a scheme). */
export function withScheme(url: string): string {
  const v = url.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`;
}

function isLocalUrl(url: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: int(5000),
    APP_NAME: z.string().default('FAP'),
    MONGO_URI: z.string().default('mongodb://127.0.0.1:27017/fap'),

    JWT_ACCESS_SECRET: z.string().min(16, 'must be at least 16 characters'),
    JWT_REFRESH_SECRET: z.string().min(16, 'must be at least 16 characters'),
    ACCESS_TOKEN_TTL: z.string().default('15m'),
    REFRESH_TOKEN_TTL: z.string().default('30d'),

    /** Comma-separated list of allowed browser origins (admin panel). */
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    /** Absolute base URL used when building media URLs. If unset, derived from each request's host. */
    PUBLIC_BASE_URL: z.string().optional(),
    TRUST_PROXY: bool(false),

    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    LOCAL_STORAGE_DIR: z.string().default('./storage'),
    /** HMAC secret for local signed media URLs. Defaults to a value derived from JWT_ACCESS_SECRET. */
    MEDIA_SIGNING_SECRET: z.string().optional(),
    /** Full URL; a bare host such as B2's `s3.us-east-005.backblazeb2.com` gets https:// added. */
    S3_ENDPOINT: z.string().transform(withScheme).optional(),
    S3_REGION: z.string().default('auto'),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY: z.string().optional(),
    S3_SECRET_KEY: z.string().optional(),
    S3_FORCE_PATH_STYLE: bool(true),
    /**
     * Endpoint used in presigned URLs handed to clients (browser, phone, ingest CLI). Defaults to
     * S3_ENDPOINT. Only needed when clients reach the bucket by a different host than the API does,
     * e.g. the local S3 emulator (API: 127.0.0.1, phone: the PC's LAN IP).
     */
    S3_PUBLIC_ENDPOINT: z.string().transform(withScheme).optional(),
    CDN_BASE_URL: z.string().optional(),
    /** `signed` = short-lived signed URLs for pages; `cdn` = plain CDN URLs (rely on CDN hotlink protection). */
    PAGE_URL_MODE: z.enum(['signed', 'cdn']).default('signed'),
    SIGNED_URL_TTL_SECONDS: int(3600),
    /** Lifetime of signed video stream URLs (long enough to watch an episode with pauses). */
    VIDEO_SIGNED_URL_TTL_SECONDS: int(4 * 3600),
    /** Lifetime of presigned upload URLs (single PUTs and multipart parts). */
    UPLOAD_URL_TTL_SECONDS: int(3 * 3600),
    /** Multipart part size. R2 requires equal-sized parts (except the last) of at least 5 MB. */
    UPLOAD_PART_SIZE_MB: z.coerce.number().int().min(5).max(512).default(10),
    /**
     * Storage budget shown by the usage endpoint / CLI. Backblaze B2 and Cloudflare R2 both give
     * 10 GB free; keep headroom. R2_BUDGET_GB is the old name and still works.
     */
    STORAGE_BUDGET_GB: z.coerce.number().positive().optional(),
    R2_BUDGET_GB: z.coerce.number().positive().optional(),
    /**
     * Which S3-compatible service S3_ENDPOINT is (only changes the hints and warnings). Detected from
     * the endpoint when unset: *.backblazeb2.com → b2, *.r2.cloudflarestorage.com → r2, else s3.
     */
    STORAGE_PROVIDER: z.enum(['b2', 'r2', 's3']).optional(),

    /**
     * Long-lived key for the local ingest CLI (`X-Ingest-Key` header, admin scope only).
     * Leave empty to disable key auth. Generate: node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
     */
    INGEST_API_KEY: z.string().min(32, 'must be at least 32 characters').optional(),
    /**
     * Server-side PDF conversion (admin PDF upload → pdftoppm on the API host). `auto` = on in
     * development, off in production: on free hosts heavy work belongs in the ingest CLI.
     */
    SERVER_PDF_PROCESSING: z.enum(['auto', 'true', 'false']).default('auto'),
    /** `false` closes sign-ups (personal server: only accounts that already exist, e.g. the seeded admin, can sign in). */
    ALLOW_REGISTRATION: bool(true),

    PDF_DPI: int(130),
    PDF_MAX_SIZE_MB: int(200),
    PDFTOPPM_PATH: z.string().default('pdftoppm'),
    PDF_PAGE_CONCURRENCY: int(2),
    WEBP_QUALITY: int(80),
    THUMB_WIDTH: int(300),
    QUEUE_CONCURRENCY: int(1),
    UPLOAD_TMP_DIR: z.string().optional(),
    REDIS_URL: z.string().optional(),

    /** Tells the app to block screenshots (Android FLAG_SECURE) inside the reader. */
    READER_SCREENSHOT_BLOCK: bool(false),
    /** Monetization is disabled by default: every episode is readable regardless of accessType. */
    MONETIZATION_ENABLED: bool(false),

    FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
    /**
     * Outgoing mail (password-reset codes). Any SMTP works, e.g. Brevo's free tier
     * (smtp-relay.brevo.com:587) or a Gmail app password (smtp.gmail.com:465, SMTP_SECURE=true).
     * Unset in development: emails are printed to the backend log instead.
     */
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: int(587),
    /** true for port 465 (implicit TLS); false for 587 (STARTTLS). */
    SMTP_SECURE: bool(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    /** Sender, e.g. "FAP <no-reply@example.com>". Defaults to SMTP_USER. */
    MAIL_FROM: z.string().optional(),
    /** Minutes a password-reset code stays valid. */
    RESET_CODE_TTL_MINUTES: int(15),

    /** A comment with this many open reports is hidden until a moderator reviews it. */
    COMMENT_AUTO_HIDE_REPORTS: int(3),
    /**
     * Secret for POST /internal/cron (header X-Cron-Secret). Lets a free external pinger such as
     * cron-job.org wake a sleeping free-tier host so scheduled episodes publish on time.
     */
    CRON_SECRET: z.string().min(16, 'must be at least 16 characters').optional(),
    /** Android package name, used by share pages to open the app. */
    ANDROID_PACKAGE: z.string().default('com.fap.reader'),
    /** Store link shown on share pages when the app isn't installed (optional). */
    APP_STORE_URL: z.string().optional(),

    /** Sentry DSN for crash reporting (5xx errors). Empty = off. */
    SENTRY_DSN: z.string().url().optional(),
  })
  .superRefine((e, ctx) => {
    if (e.STORAGE_DRIVER !== 's3') return;
    for (const key of ['S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'] as const) {
      if (!e[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'required when STORAGE_DRIVER=s3' });
    }
    // A real bucket with a localhost "public" endpoint signs every link for the local emulator.
    if (e.S3_PUBLIC_ENDPOINT && isLocalUrl(e.S3_PUBLIC_ENDPOINT) && e.S3_ENDPOINT && !isLocalUrl(e.S3_ENDPOINT)) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_PUBLIC_ENDPOINT'],
        message: `is ${e.S3_PUBLIC_ENDPOINT} but S3_ENDPOINT is ${e.S3_ENDPOINT}: leave S3_PUBLIC_ENDPOINT empty (it's only for the local emulator)`,
      });
    }
  });

/** local, or which S3-compatible service the endpoint belongs to (an explicit STORAGE_PROVIDER wins). */
export function detectStorageProvider(
  driver: 'local' | 's3',
  explicit: 'b2' | 'r2' | 's3' | undefined,
  endpoint: string | undefined,
): 'local' | 'b2' | 'r2' | 's3' {
  if (driver === 'local') return 'local';
  if (explicit) return explicit;
  let host = '';
  try {
    host = new URL(endpoint ?? '').hostname;
  } catch {
    /* no endpoint: plain AWS S3 */
  }
  if (host.endsWith('.backblazeb2.com')) return 'b2';
  if (host.endsWith('.r2.cloudflarestorage.com')) return 'r2';
  return 's3';
}

const parsed = schema.safeParse(raw);
if (!parsed.success) {
  console.error('Invalid environment configuration (see backend/.env.example):');
  for (const issue of parsed.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

const data = parsed.data;
const budgetGb = data.STORAGE_BUDGET_GB ?? data.R2_BUDGET_GB ?? 9;

const storageProvider = detectStorageProvider(data.STORAGE_DRIVER, data.STORAGE_PROVIDER, data.S3_ENDPOINT);

export const env = {
  ...data,
  LOCAL_STORAGE_DIR: path.resolve(data.LOCAL_STORAGE_DIR),
  UPLOAD_TMP_DIR: path.resolve(data.UPLOAD_TMP_DIR ?? path.join(os.tmpdir(), 'fap-uploads')),
  MEDIA_SIGNING_SECRET: data.MEDIA_SIGNING_SECRET ?? `${data.JWT_ACCESS_SECRET}:media`,
  corsOrigins: data.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  isTest: data.NODE_ENV === 'test',
  isProd: data.NODE_ENV === 'production',
  serverPdfProcessing:
    data.SERVER_PDF_PROCESSING === 'auto' ? data.NODE_ENV !== 'production' : data.SERVER_PDF_PROCESSING === 'true',
  budgetGb,
  budgetBytes: Math.round(budgetGb * 1024 ** 3),
  storageProvider,
};

export type Env = typeof env;
