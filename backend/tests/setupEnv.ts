// Runs before every test file (jest `setupFiles`), before any app module is imported.
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789';
process.env.STORAGE_DRIVER = 'local';
process.env.LOCAL_STORAGE_DIR = path.join(os.tmpdir(), `fap-test-storage-${process.pid}`);
process.env.PUBLIC_BASE_URL = '';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.INGEST_API_KEY = 'test-ingest-key-0123456789abcdefghijklmnop';
// Keep dev-only storage settings from backend/.env out of tests (dotenv never overrides these).
process.env.S3_PUBLIC_ENDPOINT = '';
process.env.CDN_BASE_URL = '';
process.env.PAGE_URL_MODE = 'signed';
process.env.CRON_SECRET = 'test-cron-secret-0123456789';
