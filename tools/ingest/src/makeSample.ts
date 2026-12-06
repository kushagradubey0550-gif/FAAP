/**
 * npm run make-sample [-- <dir>]
 *
 * Generates a sample content folder (default ./sample-content) in the folder-mode layout:
 * one series with 2 comic PDFs and 2 test-pattern videos (1080p with noise, so they compress
 * to several multipart parts and exercise resume).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { config } from './config';
import { log, run } from './util';

async function makePdf(file: string, title: string, pages: number) {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let p = 1; p <= pages; p++) {
    const page = doc.addPage([600, 1400]);
    const hue = (p * 0.17) % 1;
    page.drawRectangle({ x: 0, y: 0, width: 600, height: 1400, color: rgb(0.97, 0.96, 0.93) });
    page.drawRectangle({ x: 20, y: 20, width: 560, height: 1360, color: rgb(0.3 + hue * 0.6, 0.55, 0.85 - hue * 0.5) });
    page.drawText(title, { x: 50, y: 1300, size: 28, font: bold });
    page.drawText(`Page ${p} / ${pages}`, { x: 50, y: 700, size: 40, font: bold });
  }
  await fs.writeFile(file, await doc.save());
}

async function makeVideo(file: string, seconds: number, label: string) {
  // 1080p test pattern + moving noise (hard to compress, so the output spans several upload parts).
  await run(config().FFMPEG_PATH, [
    '-hide_banner',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=1920x1080:rate=30:duration=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-vf',
    `noise=alls=10:allf=t,drawtext=text='${label}':fontsize=96:fontcolor=white:x=60:y=60`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-shortest',
    file,
  ]);
}

async function main() {
  const root = path.resolve(process.argv[2] ?? 'sample-content');
  const dir = path.join(root, 'ingest-demo');
  await fs.mkdir(path.join(dir, 'comics'), { recursive: true });
  await fs.mkdir(path.join(dir, 'videos'), { recursive: true });

  await fs.writeFile(
    path.join(dir, 'series.json'),
    JSON.stringify(
      {
        title: 'Ingest Demo',
        description: 'Sample series created by the ingest CLI (2 comics, 2 videos).',
        genres: ['Demo'],
        status: 'ongoing',
        cover: 'cover.jpg',
        readingMode: 'vertical',
        published: true,
      },
      null,
      2,
    ),
  );
  await sharp({ create: { width: 600, height: 900, channels: 3, background: '#1d4e89' } })
    .composite([
      {
        input: Buffer.from(
          '<svg width="600" height="900"><text x="300" y="450" font-size="64" text-anchor="middle" fill="#fff" font-family="Arial" font-weight="bold">Ingest Demo</text></svg>',
        ),
      },
    ])
    .jpeg()
    .toFile(path.join(dir, 'cover.jpg'));
  log.ok('series.json + cover.jpg');

  await makePdf(path.join(dir, 'comics', 'ep-001.pdf'), 'Ingest Demo — Comic 1', 3);
  await makePdf(path.join(dir, 'comics', 'ep-002.pdf'), 'Ingest Demo — Comic 2', 4);
  await fs.writeFile(path.join(dir, 'comics', 'ep-002.json'), JSON.stringify({ title: 'The Second Chapter' }, null, 2));
  log.ok('comics/ep-001.pdf, comics/ep-002.pdf (+ ep-002.json)');

  log.step('rendering sample videos with ffmpeg (about a minute)…');
  await makeVideo(path.join(dir, 'videos', 'ep-001.mp4'), 30, 'Video 1');
  await makeVideo(path.join(dir, 'videos', 'ep-002.mp4'), 15, 'Video 2');
  await fs.writeFile(path.join(dir, 'videos', 'ep-001.json'), JSON.stringify({ title: 'Pilot' }, null, 2));
  log.ok('videos/ep-001.mp4, videos/ep-002.mp4 (+ ep-001.json)');
  log.info(
    `\nSample content ready in ${root}\nNext: npm run ingest -- folder --dir ${path.relative(process.cwd(), root) || '.'} --publish`,
  );
}

main().catch((err: unknown) => {
  log.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
