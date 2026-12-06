import './instrument';
import { createApp } from './app';
import { connectDb, disconnectDb } from './config/db';
import { env } from './config/env';
import { runMigrations } from './jobs/migrations';
import { recoverPdfJobs } from './jobs/pdfQueue';
import { startScheduler } from './jobs/scheduler';

async function main() {
  await connectDb(env.MONGO_URI);
  console.log(`[db] connected to ${env.MONGO_URI.replace(/\/\/[^@]*@/, '//***@')}`);

  await runMigrations();

  const recovered = await recoverPdfJobs();
  if (recovered) console.log(`[queue] re-queued ${recovered} unfinished PDF job(s)`);

  // Publishes due scheduled episodes now (catch-up) and every minute.
  startScheduler();

  const server = createApp().listen(env.PORT, '0.0.0.0', () => {
    console.log(`[${env.APP_NAME}] API listening on http://localhost:${env.PORT} (storage: ${env.STORAGE_DRIVER})`);
  });

  const shutdown = (signal: string) => {
    console.log(`\n${signal} received, shutting down…`);
    server.close(() => {
      disconnectDb().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
