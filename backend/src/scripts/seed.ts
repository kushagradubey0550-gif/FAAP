/**
 * npm run seed
 *
 * Creates (or resets) 1 admin user, 2 sample series and 3 sample episodes.
 * The placeholder PDFs and cover art are generated on the fly, so nothing binary
 * lives in the repo. Episodes are run through the real PDF pipeline.
 *
 * Safe to re-run: it only touches the admin account and the two sample series.
 * `npm run seed -- --admin-only` creates/resets only the admin (for a production database) and
 * refuses the default or a short password.
 */
import bcrypt from 'bcryptjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import sharp from 'sharp';
import { connectDb, disconnectDb } from '../config/db';
import { env } from '../config/env';
import { Episode, episodeKeys } from '../models/Episode';
import { Series, type ISeries } from '../models/Series';
import { User } from '../models/User';
import { storePublicImage } from '../services/images';
import { processEpisodePdf } from '../services/pdfProcessor';
import { refreshSeriesStats } from '../services/series';
import { storage } from '../services/storage';
import { recomputeSeriesBytes } from '../services/usage';
import { runMigrations } from '../jobs/migrations';

const DEFAULT_ADMIN_EMAIL = 'admin@fap.local';
const DEFAULT_ADMIN_PASSWORD = 'admin12345';
/** `npm run seed -- --admin-only`: only create/reset the admin (production), no sample series. */
const ADMIN_ONLY = process.argv.includes('--admin-only');

/** Keystrokes typed (or pasted) after an Enter, kept for the next question. */
let typeahead = '';

/** Reads one line from the terminal. `hidden` echoes nothing (for passwords). */
function ask(question: string, hidden = false): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    return Promise.reject(
      new Error(
        'No interactive terminal: set SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD, or run this in a normal terminal.',
      ),
    );
  }
  stdout.write(question);
  return new Promise((resolve, reject) => {
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const done = (err?: Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      stdout.write('\n');
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      const chars = [...chunk];
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (ch === '\r' || ch === '\n') {
          typeahead = chars
            .slice(i + 1)
            .join('')
            .replace(/^\n/, ''); // \r\n counts as one Enter
          return done();
        }
        if (ch === '\u0003') return done(new Error('Cancelled.')); // Ctrl+C
        if (ch === '\u007f' || ch === '\b') {
          if (value.length) {
            value = value.slice(0, -1);
            if (!hidden) stdout.write('\b \b');
          }
        } else if (ch >= ' ') {
          value += ch;
          if (!hidden) stdout.write(ch);
        }
      }
    };
    stdin.on('data', onData);
    if (typeahead) {
      const pending = typeahead;
      typeahead = '';
      onData(pending);
    }
  });
}

/** Where the seed is about to write, without credentials: `host/db`. */
function describeTarget(uri: string): string {
  const m = uri.match(/^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)(?:\/([^?]*))?/);
  return m ? `${m[1]}/${m[2] || 'test'}` : '(unparseable MONGO_URI)';
}

/**
 * Admin credentials. Dev seed: env or the defaults. `--admin-only`: env, otherwise asked for in
 * the terminal (password hidden and typed twice), so it never lands in shell history. The dev
 * defaults copied from .env.example count as "not set" there, so they trigger the prompt.
 */
async function adminCredentials(): Promise<{ email: string; password: string }> {
  let email = process.env.SEED_ADMIN_EMAIL;
  let password = process.env.SEED_ADMIN_PASSWORD;
  if (!ADMIN_ONLY)
    return { email: (email ?? DEFAULT_ADMIN_EMAIL).toLowerCase(), password: password ?? DEFAULT_ADMIN_PASSWORD };

  if (email?.toLowerCase() === DEFAULT_ADMIN_EMAIL) email = undefined;
  if (password === DEFAULT_ADMIN_PASSWORD) password = undefined;
  console.log(`Target database: ${describeTarget(env.MONGO_URI)}`);
  if (!email) email = (await ask('Admin email: ')).trim();
  if (!password) {
    password = await ask('Admin password (hidden, 12+ characters): ', true);
    if ((await ask('Repeat password: ', true)) !== password) throw new Error('Passwords do not match.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('That is not a valid email address.');
  if (password === DEFAULT_ADMIN_PASSWORD || password.length < 12) {
    throw new Error('Use a strong password (12+ characters, not the dev default) for a real database.');
  }
  return { email: email.toLowerCase(), password };
}

type Palette = [number, number, number][];

interface SampleSeries {
  data: Pick<
    ISeries,
    'title' | 'slug' | 'description' | 'genres' | 'status' | 'readingMode' | 'readingDirection' | 'isFeatured'
  >;
  colors: [string, string];
  episodes: { number: number; title: string; pages: number }[];
}

const SAMPLES: SampleSeries[] = [
  {
    data: {
      title: 'Skyline Couriers',
      slug: 'skyline-couriers',
      description:
        'In a city of floating districts, two rookie couriers deliver parcels nobody else dares to touch. (Sample webtoon-style series — vertical scroll.)',
      genres: ['Action', 'Sci-Fi', 'Comedy'],
      status: 'ongoing',
      readingMode: 'vertical',
      readingDirection: 'ltr',
      isFeatured: true,
    },
    colors: ['#2b5876', '#4e4376'],
    episodes: [
      { number: 1, title: 'First Delivery', pages: 4 },
      { number: 2, title: 'Wrong Address', pages: 5 },
    ],
  },
  {
    data: {
      title: 'Ronin of the Ninth Gate',
      slug: 'ronin-of-the-ninth-gate',
      description:
        'A wandering swordsman guards the last gate between two worlds. (Sample manga-style series — horizontal pages, right-to-left.)',
      genres: ['Action', 'Fantasy', 'Historical'],
      status: 'completed',
      readingMode: 'horizontal',
      readingDirection: 'rtl',
      isFeatured: false,
    },
    colors: ['#8e0e00', '#1f1c18'],
    episodes: [{ number: 1, title: 'The Gatekeeper', pages: 6 }],
  },
];

const PALETTE: Palette = [
  [0.95, 0.77, 0.36],
  [0.42, 0.72, 0.89],
  [0.93, 0.47, 0.47],
  [0.55, 0.83, 0.6],
  [0.75, 0.6, 0.9],
];

function drawCentered(page: PDFPage, font: PDFFont, text: string, y: number, size: number, white = false) {
  const width = font.widthOfTextAtSize(text, size);
  page.drawText(text, {
    x: (page.getWidth() - width) / 2,
    y,
    size,
    font,
    color: white ? rgb(1, 1, 1) : rgb(0.1, 0.1, 0.12),
  });
}

/** Builds a placeholder comic PDF: tall strips for vertical series, book pages for horizontal ones. */
async function makeSamplePdf(series: SampleSeries, episode: SampleSeries['episodes'][number]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const vertical = series.data.readingMode === 'vertical';
  const [w, h] = vertical ? [600, 1500] : [500, 720];

  for (let p = 1; p <= episode.pages; p++) {
    const page = doc.addPage([w, h]);
    page.drawRectangle({ x: 0, y: 0, width: w, height: h, color: rgb(0.98, 0.97, 0.95) });

    // Panels with gutters.
    const panels = vertical ? 3 : 2;
    const gutter = 16;
    const panelH = (h - gutter * (panels + 1)) / panels;
    for (let i = 0; i < panels; i++) {
      const [r, g, b] = PALETTE[(p + i) % PALETTE.length]!;
      const y = h - gutter - (i + 1) * panelH - i * gutter;
      page.drawRectangle({
        x: gutter,
        y,
        width: w - gutter * 2,
        height: panelH,
        color: rgb(r, g, b),
        borderColor: rgb(0.1, 0.1, 0.12),
        borderWidth: 3,
      });
      drawCentered(page, regular, `Panel ${i + 1}`, y + panelH / 2 - 10, 22);
    }

    drawCentered(page, bold, series.data.title, h - 60, 26);
    drawCentered(page, bold, `Episode ${episode.number}: ${episode.title}`, h - 92, 18);
    drawCentered(page, bold, `PAGE ${p} / ${episode.pages}`, 40, 30);
    if (series.data.readingDirection === 'rtl') drawCentered(page, regular, '<<< read right to left <<<', 80, 14);
  }
  return doc.save();
}

function coverSvg(title: string, [from, to]: [string, string], width: number, height: number): Buffer {
  const words = title.split(' ');
  const lines: string[] = [];
  for (const word of words) {
    const last = lines[lines.length - 1];
    if (last && (last + ' ' + word).length <= 12) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const size = Math.round(width / 9);
  const text = lines
    .map(
      (line, i) =>
        `<text x="50%" y="${height * 0.42 + i * size * 1.15}" font-size="${size}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="bold" fill="#fff">${line}</text>`,
    )
    .join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <circle cx="${width * 0.8}" cy="${height * 0.15}" r="${width * 0.25}" fill="#ffffff" opacity="0.08"/>
    ${text}
    <text x="50%" y="${height - size * 0.6}" font-size="${size * 0.35}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" fill="#ffffffcc">${env.APP_NAME} SAMPLE</text>
  </svg>`);
}

async function removeSeriesCompletely(slug: string) {
  const existing = await Series.findOne({ slug });
  if (!existing) return;
  const episodes = await Episode.find({ seriesId: existing._id }).select('_id');
  for (const e of episodes) {
    const id = String(e._id);
    await storage.deletePrefix(episodeKeys.pagesPrefix(id));
    await storage.deletePrefix(episodeKeys.privatePrefix(id));
    await storage.deletePrefix(episodeKeys.publicPrefix(id));
  }
  await storage.deletePrefix(`public/series/${existing._id}/`);
  await Episode.deleteMany({ seriesId: existing._id });
  await existing.deleteOne();
}

async function main() {
  const admin = await adminCredentials();
  await connectDb(env.MONGO_URI);
  await User.syncIndexes();
  await runMigrations();

  // ── Admin ──
  const passwordHash = await bcrypt.hash(admin.password, 12);
  await User.findOneAndUpdate(
    { email: admin.email },
    { $set: { name: 'Admin', role: 'admin', isBanned: false, passwordHash } },
    { upsert: true, setDefaultsOnInsert: true },
  );
  // Only the well-known dev default is ever echoed; a real password never is.
  const shown = admin.password === DEFAULT_ADMIN_PASSWORD ? admin.password : '(password not shown)';
  console.log(`✔ admin user: ${admin.email} / ${shown}`);
  if (ADMIN_ONLY) return;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fap-seed-'));
  try {
    for (const sample of SAMPLES) {
      await removeSeriesCompletely(sample.data.slug);
      const series = await Series.create({ ...sample.data, isPublished: true });
      series.coverKey = await storePublicImage({
        buffer: await sharp(coverSvg(sample.data.title, sample.colors, 600, 900))
          .png()
          .toBuffer(),
        keyPrefix: `public/series/${series._id}/cover`,
        preset: 'cover',
      });
      series.bannerKey = await storePublicImage({
        buffer: await sharp(coverSvg(sample.data.title, sample.colors, 1600, 900))
          .png()
          .toBuffer(),
        keyPrefix: `public/series/${series._id}/banner`,
        preset: 'banner',
      });
      await series.save();
      await recomputeSeriesBytes(series._id);

      for (const ep of sample.episodes) {
        const episode = await Episode.create({ seriesId: series._id, number: ep.number, title: ep.title });
        const id = String(episode._id);
        const pdfPath = path.join(tmpDir, `${id}.pdf`);
        await fs.writeFile(pdfPath, await makeSamplePdf(sample, ep));
        await storage.putFile(episodeKeys.pdf(id), pdfPath, 'application/pdf');
        await Episode.updateOne({ _id: id }, { $set: { pdfKey: episodeKeys.pdf(id), processingStatus: 'uploaded' } });

        await processEpisodePdf(id);
        const processed = await Episode.findById(id);
        if (processed?.processingStatus === 'ready') {
          processed.publishStatus = 'published';
          processed.publishedAt = new Date();
          await processed.save();
          console.log(`✔ ${sample.data.title} — Ep ${ep.number}: ${processed.pages.length} pages, published`);
        } else {
          console.warn(
            `✖ ${sample.data.title} — Ep ${ep.number}: processing ${processed?.processingStatus} (${processed?.errorMessage ?? ''})`,
          );
        }
      }
      await refreshSeriesStats(series._id);
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main()
  .then(() => console.log('Seed complete.'))
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDb());
