import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { waitForPdfQueue } from '../src/jobs/pdfQueue';
import { LocalStorageDriver, storage } from '../src/services/storage';
import { clearDb, startDb, stopDb } from './helpers/db';
import { createSeries, createUser, login } from './helpers/factory';

function hasPdftoppm(): boolean {
  try {
    execFileSync(env.PDFTOPPM_PATH, ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// The pipeline needs poppler's pdftoppm; skip (don't fail) on machines without it.
const describeIfPoppler = hasPdftoppm() ? describe : describe.skip;

const app = createApp();
let token = '';
let tmpDir = '';

async function writePdf(pages: number): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) doc.addPage([300, 450]).drawText(`Page ${i}`, { x: 50, y: 200, size: 30, font });
  const file = path.join(tmpDir, `test-${pages}-${Date.now()}.pdf`);
  fs.writeFileSync(file, await doc.save());
  return file;
}

beforeAll(async () => {
  await startDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fap-pdf-test-'));
});
beforeEach(async () => {
  const admin = await createUser('admin');
  token = (await login(app, admin.email)).accessToken;
});
afterEach(clearDb);
afterAll(async () => {
  await stopDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function createEpisode() {
  const series = await createSeries();
  const res = await request(app)
    .post('/api/admin/episodes')
    .set('Authorization', `Bearer ${token}`)
    .send({ seriesId: String(series._id), title: 'Pipeline test' });
  expect(res.status).toBe(201);
  expect(res.body.data.number).toBe(1);
  return res.body.data.id as string;
}

describeIfPoppler('PDF pipeline', () => {
  it('converts an uploaded PDF into WebP pages and thumbnails', async () => {
    const id = await createEpisode();
    const upload = await request(app)
      .post(`/api/admin/episodes/${id}/pdf`)
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', await writePdf(3));
    expect(upload.status).toBe(202);
    expect(upload.body.data.processingStatus).toBe('uploaded');

    await waitForPdfQueue();

    const res = await request(app).get(`/api/admin/episodes/${id}`).set('Authorization', `Bearer ${token}`);
    expect(res.body.data.processingStatus).toBe('ready');
    expect(res.body.data.pages).toHaveLength(3);
    expect(res.body.data.thumbnailUrl).toMatch(/\/media\/public\/episodes\//);
    for (const page of res.body.data.pages) {
      expect(page.width).toBeGreaterThan(0);
      expect(page.height).toBeGreaterThan(page.width); // portrait page stays portrait
    }

    const local = storage as LocalStorageDriver;
    expect(fs.existsSync(local.resolve(`episodes/${id}/pages/3.webp`))).toBe(true);
    expect(fs.existsSync(local.resolve(`episodes/${id}/thumbs/3.webp`))).toBe(true);
    expect(fs.existsSync(local.resolve(`private/episodes/${id}/source.pdf`))).toBe(true);

    // Reprocessing with a shorter PDF removes leftover pages and bumps the cache version.
    await request(app)
      .post(`/api/admin/episodes/${id}/pdf`)
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', await writePdf(2));
    await waitForPdfQueue();
    const again = await request(app).get(`/api/admin/episodes/${id}`).set('Authorization', `Bearer ${token}`);
    expect(again.body.data.pages).toHaveLength(2);
    expect(again.body.data.pagesVersion).toBe(2);
    expect(fs.existsSync(local.resolve(`episodes/${id}/pages/3.webp`))).toBe(false);
  });

  it('rejects files that are not PDFs', async () => {
    const id = await createEpisode();
    const fake = path.join(tmpDir, 'fake.pdf');
    fs.writeFileSync(fake, 'hello, I am not a pdf');
    const res = await request(app)
      .post(`/api/admin/episodes/${id}/pdf`)
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', fake);
    expect(res.status).toBe(400);
  });

  it('marks a corrupt PDF as failed, blocks publishing, and allows retry', async () => {
    const id = await createEpisode();
    const corrupt = path.join(tmpDir, 'corrupt.pdf');
    fs.writeFileSync(corrupt, '%PDF-1.7\nthis is not really a pdf');
    await request(app)
      .post(`/api/admin/episodes/${id}/pdf`)
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', corrupt);
    await waitForPdfQueue();

    const res = await request(app).get(`/api/admin/episodes/${id}`).set('Authorization', `Bearer ${token}`);
    expect(res.body.data.processingStatus).toBe('failed');
    expect(res.body.data.errorMessage).toEqual(expect.any(String));

    const publish = await request(app)
      .post(`/api/admin/episodes/${id}/publish`)
      .set('Authorization', `Bearer ${token}`);
    expect(publish.status).toBe(400);

    const retry = await request(app)
      .post(`/api/admin/episodes/${id}/reprocess`)
      .set('Authorization', `Bearer ${token}`);
    expect(retry.status).toBe(202);
    await waitForPdfQueue();
  });

  it('publishes a ready episode and updates the series episode count', async () => {
    const id = await createEpisode();
    await request(app)
      .post(`/api/admin/episodes/${id}/pdf`)
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', await writePdf(1));
    await waitForPdfQueue();
    const publish = await request(app)
      .post(`/api/admin/episodes/${id}/publish`)
      .set('Authorization', `Bearer ${token}`);
    expect(publish.status).toBe(200);
    expect(publish.body.data.publishStatus).toBe('published');

    const ep = await request(app).get(`/api/episodes/${id}`);
    expect(ep.status).toBe(200);
    const series = await request(app).get(`/api/series/${ep.body.data.seriesId}`);
    expect(series.body.data.episodeCount).toBe(1);
  });
});
