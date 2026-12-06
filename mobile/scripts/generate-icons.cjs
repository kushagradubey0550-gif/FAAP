/**
 * Generates the app icon set and Play Store graphics from one vector mark (an open book on the accent
 * colour, the same mark as the splash screen). Replace the SVG below with real artwork any time.
 * Run: node scripts/generate-icons.cjs   → assets/icon.png, assets/android-icon-*.png, assets/favicon.png,
 * store/play-icon-512.png, store/feature-graphic-1024x500.png
 */
const path = require('path');
// sharp comes with the backend's dependencies: run `npm install` in ../backend first.
const sharp = require(path.join(__dirname, '../../backend/node_modules/sharp'));
const A = path.join(__dirname, '../assets');
const S = path.join(__dirname, '../store');
const ACCENT = '#ff6b4a', DARK = '#0d0f14';
const book = (k, fillL = '#ffffff', fillR = '#ffffff', opR = 0.82) => `
 <g transform="translate(512 512) scale(${k}) translate(-512 -508)">
  <path d="M322 382 Q412 344 498 392 L498 672 Q412 628 322 662 Z" fill="${fillL}"/>
  <path d="M702 382 Q612 344 526 392 L526 672 Q612 628 702 662 Z" fill="${fillR}" fill-opacity="${opR}"/>
 </g>`;
const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
const out = (buf, file, size, flatten) => {
  let s = sharp(buf);
  if (size) s = s.resize(size, size);
  if (flatten) s = s.flatten({ background: flatten });
  return s.png().toFile(file).then(() => console.log('wrote', path.basename(file)));
};
const fullIcon = svg(1024, 1024, `<rect width="1024" height="1024" fill="${ACCENT}"/>${book(1.45)}`);
(async () => {
  // iOS / legacy icon: full-bleed, no transparency.
  await out(fullIcon, path.join(A, 'icon.png'), 1024, ACCENT);
  // Android adaptive icon: the mark inside the 66% safe zone; background is a separate layer.
  await out(svg(1024, 1024, book(1.2)), path.join(A, 'android-icon-foreground.png'), 1024);
  await out(svg(1024, 1024, `<rect width="1024" height="1024" fill="${ACCENT}"/>`), path.join(A, 'android-icon-background.png'), 1024);
  // Android 13 themed icon: a single-colour silhouette.
  await out(svg(1024, 1024, book(1.2, '#ffffff', '#ffffff', 1)), path.join(A, 'android-icon-monochrome.png'), 1024);
  await out(fullIcon, path.join(A, 'favicon.png'), 48, ACCENT);
  // Play Store listing assets.
  await out(fullIcon, path.join(S, 'play-icon-512.png'), 512, ACCENT);
  const feature = svg(1024, 500, `
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b1f2a"/><stop offset="1" stop-color="${DARK}"/></linearGradient></defs>
    <rect width="1024" height="500" fill="url(#g)"/>
    <circle cx="900" cy="80" r="260" fill="${ACCENT}" fill-opacity="0.10"/>
    <svg x="110" y="120" width="260" height="260" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="230" fill="${ACCENT}"/>${book(1.45)}</svg>
    <text x="420" y="240" font-family="Segoe UI, Roboto, Arial, sans-serif" font-size="96" font-weight="800" fill="#ffffff">FAP</text>
    <text x="424" y="300" font-family="Segoe UI, Roboto, Arial, sans-serif" font-size="32" fill="#b8bfcc">Comics and videos, episode by episode</text>`);
  await sharp(feature).flatten({ background: DARK }).png().toFile(path.join(S, 'feature-graphic-1024x500.png'));
  console.log('wrote feature-graphic-1024x500.png');
})().catch((e) => { console.error(e); process.exit(1); });
