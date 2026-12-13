#!/usr/bin/env node
/**
 * Run the app on a USB-connected Android phone against the backend on this PC.
 *
 *   npm run phone          adb reverse for every port the phone needs, start Metro, open the app in Expo Go
 *   npm run phone:reverse  only the adb reverse part (after re-plugging the phone)
 *
 * With `adb reverse`, `localhost:<port>` on the phone reaches the same port on this PC, so the app, the API
 * and the storage emulator all use plain `localhost` URLs: no LAN IP, works without Wi-Fi.
 *
 * Ports come from the config files (change them there, nothing is hard-coded here):
 *   - Metro:            METRO_PORT in mobile/.env (default 8081)
 *   - API:              EXPO_PUBLIC_API_URL in mobile/.env (e.g. http://localhost:5000/api)
 *   - storage emulator: S3_PUBLIC_ENDPOINT in backend/.env (e.g. http://localhost:4569), used in signed media URLs
 *   - media base:       PUBLIC_BASE_URL in backend/.env, if it's set to a localhost address
 */
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const MOBILE = path.join(__dirname, '..');
const BACKEND = path.join(MOBILE, '..', 'backend');

function readEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*(?:#.*)?$/.exec(line);
    if (m && m[2] !== '') out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

function fail(msg) {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}

function findAdb() {
  const candidates = [
    process.env.ADB,
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools', 'adb'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
    'adb',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      execFileSync(c, ['version'], { stdio: 'ignore' });
      return c;
    } catch {
      /* try the next one */
    }
  }
  fail('adb not found. Install Android platform-tools (winget install Google.PlatformTools) or set ADB=<path to adb>.');
}

/** Port of a localhost URL, or null if the URL points somewhere else (then no reverse is needed). */
function localPort(url, label) {
  if (!url) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    fail(`${label} is not a valid URL: ${url}`);
  }
  if (!['localhost', '127.0.0.1'].includes(u.hostname)) {
    console.log(`  · ${label} = ${url} (not localhost: the phone must reach that host itself, no reverse)`);
    return null;
  }
  return Number(u.port || (u.protocol === 'https:' ? 443 : 80));
}

const mobileEnv = readEnv(path.join(MOBILE, '.env'));
const backendEnv = readEnv(path.join(BACKEND, '.env'));
const metroPort = Number(process.env.METRO_PORT || mobileEnv.METRO_PORT || 8081);
const apiUrl = mobileEnv.EXPO_PUBLIC_API_URL;
if (!apiUrl) {
  console.log('  · EXPO_PUBLIC_API_URL is empty in mobile/.env: the app will use http://localhost:5000/api over USB');
}

const ports = new Map([[metroPort, 'Metro (app bundle)']]);
const apiPort = apiUrl ? localPort(apiUrl, 'EXPO_PUBLIC_API_URL') : 5000;
if (apiPort) ports.set(apiPort, 'API');
if (backendEnv.STORAGE_DRIVER === 's3') {
  const s3 = backendEnv.S3_PUBLIC_ENDPOINT || backendEnv.S3_ENDPOINT;
  const s3Port = localPort(s3, 'S3_PUBLIC_ENDPOINT (backend/.env)');
  if (s3Port) ports.set(s3Port, 'storage emulator (signed media URLs)');
}
const mediaPort = localPort(backendEnv.PUBLIC_BASE_URL, 'PUBLIC_BASE_URL (backend/.env)');
if (mediaPort && !ports.has(mediaPort)) ports.set(mediaPort, 'media base URL');

const adb = findAdb();
const devices = execFileSync(adb, ['devices'])
  .toString()
  .split(/\r?\n/)
  .slice(1)
  .map((l) => l.trim().split(/\s+/))
  .filter((p) => p[0]);
const serial = process.env.ANDROID_SERIAL;
const ready = devices.filter(([id, state]) => state === 'device' && (!serial || id === serial));
const unauthorized = devices.filter(([, state]) => state === 'unauthorized');
if (!ready.length) {
  if (unauthorized.length)
    fail('Phone is "unauthorized": unlock it and tap "Allow" on the USB debugging prompt, then run this again.');
  fail(
    'No phone found. Plug it in, enable USB debugging (Developer options), choose "File transfer" USB mode, then run: adb devices',
  );
}
if (ready.length > 1 && !serial) {
  fail(`More than one device (${ready.map((d) => d[0]).join(', ')}). Pick one: set ANDROID_SERIAL=<id> and run again.`);
}
const target = ['-s', ready[0][0]];

console.log(`\nPhone ${ready[0][0]}: setting up adb reverse`);
for (const [port, label] of ports) {
  execFileSync(adb, [...target, 'reverse', `tcp:${port}`, `tcp:${port}`]);
  console.log(`  ✔ phone localhost:${port} → PC localhost:${port}   ${label}`);
}

if (!process.argv.includes('--start')) process.exit(0);

// ── Start Metro on localhost and open the app in Expo Go once it's up ──
const url = `exp://localhost:${metroPort}`;
console.log(`\nStarting Metro on port ${metroPort}…`);
// One command string (the port is a number): Windows needs a shell to run npx.
const expo = spawn(`npx expo start --localhost --port ${metroPort}`, { cwd: MOBILE, stdio: 'inherit', shell: true });
expo.on('exit', (code) => process.exit(code ?? 0));

function status() {
  return new Promise((resolve) => {
    http
      .get(`http://localhost:${metroPort}/status`, (res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => resolve(body.includes('packager-status:running')));
      })
      .on('error', () => resolve(false));
  });
}

(async () => {
  for (let i = 0; i < 120; i++) {
    if (await status()) {
      try {
        execFileSync(adb, [...target, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url], {
          stdio: 'ignore',
        });
        console.log(`\n✔ Opened ${url} on the phone (Expo Go). If nothing happens, open Expo Go and enter that URL.\n`);
      } catch {
        console.log(`\n· Couldn't open the app automatically. In Expo Go, enter: ${url}\n`);
      }
      return;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log(`\n· Metro didn't report ready within 2 minutes. When it does, open ${url} in Expo Go.\n`);
})();
