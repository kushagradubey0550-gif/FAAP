# FAP — episode-wise comics reader

Monorepo with three apps and the ingest tool. See [PROJECT.md](PROJECT.md) for the full spec and [CHANGELOG.md](CHANGELOG.md) for progress.

| Package | What | Port |
|---|---|---|
| [backend/](backend/README.md) | Express + MongoDB API, PDF → WebP pipeline, local/S3 storage | 5000 |
| [admin/](admin/README.md) | React (Vite) admin panel | 5173 |
| [mobile/](mobile/README.md) | React Native (Expo) reader app | 8081 (Metro) |
| [tools/ingest/](tools/ingest/README.md) | `fap-ingest` CLI: converts comics/videos on your PC and uploads them straight to storage | – |

## Quick start (Windows, no Docker)

Prerequisites: Node 22+ (tested on 24), MongoDB running on `127.0.0.1:27017`, poppler (`pdftoppm`).

```powershell
winget install MongoDB.Server            # runs as a Windows service
winget install oschwartz10612.Poppler    # pdftoppm (open a new terminal afterwards)
```

Then, in separate terminals:

```bash
# 0. Storage: local S3-compatible emulator (stands in for Cloudflare R2 in development)
cd backend && npm run dev:s3

# 1. API (first time: copy .env.example to .env and fill in the JWT secrets + INGEST_API_KEY)
cd backend && npm install && npm run seed && npm run dev

# 2. Admin panel → http://localhost:5173  (login: admin@fap.local / admin12345)
cd admin && npm install && npm run dev

# 3. Mobile app → scan the QR code with Expo Go (phone on the same Wi-Fi)
cd mobile && npm install && npx expo start
```

With Docker instead: `docker compose up -d mongo redis` starts the databases, and `docker compose --profile full up -d` also runs the API in a container (that image includes poppler).

Content ingest (comics and videos from your PC): see [tools/ingest/README.md](tools/ingest/README.md). Install the tools with `winget install Gyan.FFmpeg` (ffmpeg) alongside Poppler.

## Running on a USB-connected Android phone

[RUN_ON_PHONE.md](RUN_ON_PHONE.md): start commands, `npm run phone` (adb reverse for every port + Metro + Expo Go), adding content, common errors.

## Deploying (free tiers)

[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): the API and admin panel on Render (Blueprint in [render.yaml](render.yaml)), MongoDB Atlas M0, Cloudflare R2, a cron-job.org pinger, the ingest CLI against production, `fap://` deep links without a domain, and sharing the Android APK as an alternative to the Play Store.
