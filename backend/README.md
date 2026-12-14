# FAP backend

Express 5 + TypeScript + MongoDB (Mongoose 9). Converts uploaded PDFs into page-wise WebP images and serves them through signed URLs.

## Setup

1. **MongoDB** on `mongodb://127.0.0.1:27017` (`winget install MongoDB.Server`, or `docker compose up -d mongo`).
2. **Poppler** (`pdftoppm`) — `winget install oschwartz10612.Poppler` on Windows, `apt install poppler-utils` on Linux, `brew install poppler` on macOS. If it is not on PATH, set `PDFTOPPM_PATH` to the full path of `pdftoppm(.exe)`.
3. Configure and install:

```bash
cp .env.example .env
# fill JWT_ACCESS_SECRET and JWT_REFRESH_SECRET:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
npm install
```

## Scripts

| Command | What |
|---|---|
| `npm run dev` | API with auto-reload on http://localhost:5000 (listens on all interfaces, so phones on your LAN can reach it) |
| `npm run dev:s3` | Local S3-compatible storage (s3rver) on port 4569, the dev stand-in for Cloudflare R2. See [Storage](#storage-local-s3-emulator-and-cloudflare-r2) |
| `npm run storage:cors` | Applies the admin panel's CORS rule to the configured bucket |
| `npm run seed` | Creates/resets the admin user (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, default `admin@fap.local` / `admin12345`), 2 sample series and 3 sample episodes (PDFs generated and run through the real pipeline) |
| `npm test` | Jest + Supertest: auth, episode access, PDF pipeline, S3 storage driver. Uses an in-memory MongoDB; set `MONGOMS_SYSTEM_BINARY` to an installed `mongod` to skip the download. Pipeline tests are skipped if `pdftoppm` is missing. The S3 suite runs against a built-in emulator (s3rver); set `S3_TEST_ENDPOINT`, `S3_TEST_BUCKET`, `S3_TEST_ACCESS_KEY`, `S3_TEST_SECRET_KEY` to run it against a real R2 bucket |
| `npm run build` / `npm start` | Compile to `dist/` and run |
| `npm run typecheck` / `npm run lint` / `npm run format` | Quality checks |

## How it works

- **Upload**: `POST /api/admin/episodes/:id/pdf` (multipart `pdf`) → magic-byte check → stored privately at `private/episodes/<id>/source.pdf` → status `uploaded` → queued.
- **Queue** (`src/jobs/pdfQueue.ts`): in-process, deduplicated, `QUEUE_CONCURRENCY` jobs at a time. Unfinished jobs are re-queued on boot. Can be swapped for BullMQ without touching controllers.
- **Pipeline** (`src/services/pdfProcessor.ts`): `pdftoppm -r $PDF_DPI -png` → `sharp` WebP (quality `WEBP_QUALITY`) + thumbnail (`THUMB_WIDTH`), `PDF_PAGE_CONCURRENCY` pages at a time → `episodes/<id>/pages/<n>.webp` and `episodes/<id>/thumbs/<n>.webp` → status `ready` (or `failed` + `errorMessage`). A 16:9 episode thumbnail is generated from page 1 unless the admin uploaded one.
- **Storage** (`src/services/storage/`): `STORAGE_DRIVER=local` (files under `LOCAL_STORAGE_DIR`, served by `/media`) or `s3` (S3/R2/MinIO). The DB stores **keys**, never URLs.
  - `public/…` (covers, banners, episode thumbnails): plain URLs locally or via `CDN_BASE_URL`; on a private S3/R2 bucket without a CDN they are presigned for 7 days.
  - `episodes/…` (pages): signed URLs expiring after `SIGNED_URL_TTL_SECONDS` (HMAC for local, presigned for S3). `PAGE_URL_MODE=cdn` switches to plain CDN URLs if you rely on CDN hotlink protection instead. Signed URLs are aligned to half-TTL windows, so repeated requests get the same (cacheable) URL.
  - `private/…` (original PDFs): never served.
- **Visibility**: readers only see series with `isPublished` and episodes that are both `published` and `ready`. A request with an admin token can preview drafts through the same public endpoints.

## Storage: local S3 emulator and Cloudflare R2

Direct uploads (ingest CLI, admin video upload) need `STORAGE_DRIVER=s3`. Production uses **Backblaze B2** (10 GB free, no card; Cloudflare R2 works the same way). Development uses a local emulator with the same API.

### Development: local emulator
```bash
npm run dev:s3      # terminal 1: S3-compatible storage on :4569 (data in backend/.s3rver/)
npm run dev         # terminal 2: API
npm run seed        # once: sample data into the emulator
```
In `backend/.env`:
```
STORAGE_DRIVER=s3
S3_ENDPOINT=http://127.0.0.1:4569
S3_REGION=us-east-1
S3_BUCKET=fap
S3_ACCESS_KEY=S3RVER
S3_SECRET_KEY=S3RVER
S3_PUBLIC_ENDPOINT=http://localhost:4569   # phone on Wi-Fi: http://<PC LAN IP>:4569
```
Android emulator: `adb reverse tcp:4569 tcp:4569` (and 5000, 8081). The emulator store has no `ListParts`/`AbortMultipartUpload`; the ingest CLI doesn't need them.

### Production: Backblaze B2 (or Cloudflare R2, or any S3-compatible store)

The S3 driver is provider-neutral: endpoint, region, bucket, key and addressing style all come from env, and clients only get presigned GET, PUT and UploadPart URLs (no browser POST uploads). Step-by-step setup (bucket, application key, CORS): [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md), step 3.

| | Backblaze B2 (production, no card) | Cloudflare R2 (needs a card) |
|---|---|---|
| `S3_ENDPOINT` | `https://s3.<region>.backblazeb2.com` | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `S3_REGION` | the `<region>` from the endpoint, e.g. `us-west-004` | `auto` |
| `S3_BUCKET` | your private bucket | your bucket |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | application key **keyID** / **applicationKey** (bucket-scoped, Read and Write; the master key doesn't work with the S3 API) | API token Access Key ID / Secret |
| `S3_FORCE_PATH_STYLE` | `true` (B2 accepts path-style and virtual-hosted; `false` switches to `<bucket>.s3.<region>.backblazeb2.com`) | `true` |
| `S3_PUBLIC_ENDPOINT` | empty | empty |
| `STORAGE_BUDGET_GB` | `9` (10 GB free) | `9` |

`STORAGE_PROVIDER` (`b2`, `r2`, `s3`) is detected from `S3_ENDPOINT`; it only changes hints, e.g. `GET /api/admin/storage/usage` adds `freeEgressBytesPerMonth` for B2 (downloads are free up to 3× what you store per month), which `fap-ingest usage` turns into "comic reads / video views that fit".

**S3-compatibility details handled in code:** the AWS SDK's default CRC32 checksums are off (`requestChecksumCalculation: 'WHEN_REQUIRED'`), and calls that must carry a checksum (`DeleteObjects`, `PutBucketCors`) send `Content-MD5` instead of `x-amz-checksum-crc32`, which B2 has rejected (`src/services/storage/contentMd5.ts`). Presigned PUT/UploadPart URLs carry no checksum parameters, so browsers and the CLI upload with a plain PUT.

**CORS** (only for admin-panel video uploads straight to the bucket): `npm run storage:cors` applies `GET/PUT/HEAD` from `CORS_ORIGINS` with `ExposeHeaders: ETag` (browser multipart uploads read each part's ETag) through the S3 API. The API's own key usually may not change bucket settings; pass a temporary admin key for that one command with `STORAGE_ADMIN_KEY_ID` / `STORAGE_ADMIN_SECRET` (B2: a key for all buckets, Read and Write; R2: "Admin Read & Write").

**Verify against the real bucket:** `S3_TEST_ENDPOINT=… S3_TEST_REGION=… S3_TEST_BUCKET=… S3_TEST_ACCESS_KEY=… S3_TEST_SECRET_KEY=… npx jest tests/s3Driver.test.ts` runs the storage suite (presigned GET, **range requests**, presigned PUT with the signed Content-Type, presigned multipart upload and abort, Content-MD5 deletes) against it.

**Range requests / video seeking** need no configuration: presigned GET URLs (B2, R2, the emulator) honour `Range` headers. Video stream URLs live `VIDEO_SIGNED_URL_TTL_SECONDS` (4 h).

**Budget:** `GET /api/admin/storage/usage` sums the real stored size of every episode (pages, thumbnails, video) and series image against `STORAGE_BUDGET_GB` (default 9 of the free 10 GB; the old name `R2_BUDGET_GB` still works). It warns at 80% and 95%.

## API (Phase 1)

All responses use `{ success, data, message, pagination? }`.

| Method & path | Auth |
|---|---|
| `POST /api/auth/login`, `/auth/refresh`, `/auth/logout` (register / reset: see Step 5 below) | – |
| `GET /api/me` | user |
| `GET /api/config` | – |
| `GET /api/series?search=&genre=&status=&sort=latest\|popular\|az\|updated&page=&limit=` | – |
| `GET /api/series/:idOrSlug`, `GET /api/series/:idOrSlug/episodes?order=asc\|desc` | – |
| `GET /api/episodes/:id` (signed page URLs, prev/next ids, series reading defaults) | – |
| `GET/POST /api/admin/series`, `GET/PATCH/DELETE /api/admin/series/:id`, `POST …/:id/cover`, `POST …/:id/banner` | admin |
| `GET /api/admin/episodes?seriesId=`, `POST /api/admin/episodes`, `GET/PATCH/DELETE /api/admin/episodes/:id` | admin |
| `POST /api/admin/episodes/:id/pdf`, `…/reprocess`, `…/thumbnail`, `…/publish`, `…/unpublish` | admin |

Quick check with curl:

```bash
TOKEN=$(curl -s localhost:5000/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"admin@fap.local","password":"admin12345"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.accessToken')
curl -s localhost:5000/api/admin/series -H "Authorization: Bearer $TOKEN"
```

### Added in addendum Step 1 (video + direct uploads)

| Method & path | Auth |
|---|---|
| `GET /api/home`: featured, `latestComics`, `latestVideos`, popular, genre rows | – |
| `GET /api/series/:id/episodes?type=comic\|video&order=` (defaults to `comic`) | – |
| `GET /api/episodes/:id`: also returns `playback` for videos: `{ source:'r2', streamUrl }` or `{ source:'youtube', youtubeId }` | – |
| `POST /api/admin/uploads/presign`: `{episodeId, files[]}` presigned PUTs · `{episodeId, multipart}` start a multipart video upload · `{episodeId, resume}` re-sign remaining parts | admin / ingest key |
| `POST /api/admin/uploads/complete`: `{episodeId, comic:{pages[], thumbnailKey?}}` or `{episodeId, video:{source:'r2', …, multipart?} \| {source:'youtube', youtube}}` | admin / ingest key |
| `POST /api/admin/uploads/abort`: `{episodeId, uploadId}` | admin / ingest key |
| `GET /api/admin/storage/usage` | admin / ingest key |
| `GET /api/admin/storage/verify?seriesId=` | admin / ingest key |
| `GET /api/admin/config`: `{ directUploads, serverPdfProcessing, budgetGb, uploadPartSizeMb }` | admin / ingest key |

Admin routes accept an admin access token **or** the header `X-Ingest-Key: $INGEST_API_KEY` (admin scope only, used by `tools/ingest`). With `SERVER_PDF_PROCESSING=auto`, `POST /admin/episodes/:id/pdf` and `/reprocess` are refused in production: comics go through the ingest CLI.

### Added in addendum Step 5 (reader accounts, Phase 2)

| Method & path | Auth |
|---|---|
| `POST /api/auth/register` `{name, email, password}` → `{user, accessToken, refreshToken}` (409 if the email is taken; password ≥ 8 chars) | – |
| `POST /api/auth/forgot-password` `{email}`: same reply whether or not the account exists; emails a 6-digit code (15 min, 5 tries, at most 1 per minute) | – |
| `POST /api/auth/reset-password` `{email, code, password}`: sets the password, signs out every device, returns a new session | – |
| `PATCH /api/me` `{name?, settings?: {theme, readingMode, readingDirection, autoplayNext, dataSaver}}` (null mode/direction = follow the series) | user |
| `PUT /api/progress/:episodeId`: comics `{lastPage, totalPages?, completed?}`, videos `{lastPositionSec, durationSec?, completed?}` | user |
| `POST /api/progress/sync` `{items: [{episodeId, …fields, updatedAt}], since?}` → `{items, applied, serverTime}`: newest `updatedAt` wins per episode | user |
| `GET /api/progress/continue` (unfinished, one per series), `GET /api/history?type=comic\|video&page=&limit=` | user |
| `GET /api/favorites`, `POST /api/favorites/sync` `{seriesIds}`, `POST`/`DELETE /api/favorites/:seriesId` | user |
| `GET /api/genres` → `[{genre, count}]` | – |
| `GET /api/series` also takes `type=comic\|video` and `ids=a,b,c` (max 100) | – |
| `GET /api/series/:id` → real `isFavorite`; `GET /api/episodes/:id` → `progress` (the reader's saved position, or null) | optional |

A read is counted (episode `reads`, series `totalReads`, and the dashboard's daily reads) the first time a signed-in reader saves progress on an episode.

### Added in Phase 3 (engagement)

| Method & path | Auth |
|---|---|
| `POST`/`DELETE /api/episodes/:id/like` → `{liked, likes}` | user |
| `PUT /api/episodes/:id/rating` `{value: 1-5}`, `DELETE /api/episodes/:id/rating` → `{myRating, ratingAvg, ratingCount}` | user |
| `GET /api/episodes/:id` adds `engagement: {likes, liked, ratingAvg, ratingCount, myRating, commentCount}`; episode lists add `downloadBytes` (null for YouTube) | optional |
| `GET /api/episodes/:id/comments?parentId=&page=&limit=`: top level newest first, replies oldest first; hidden comments and comments by people you blocked are left out | optional |
| `POST /api/episodes/:id/comments` `{text (≤1000), parentId?}` (one level of replies), `DELETE /api/comments/:id` (own comment, or admin) | user |
| `POST /api/comments/:id/report` `{reason: spam\|abuse\|spoiler\|other, note?}`: once per person; `COMMENT_AUTO_HIDE_REPORTS` (3) open reports hide it until reviewed | user |
| `GET /api/me/blocked`, `POST`/`DELETE /api/users/:id/block` | user |
| `POST`/`DELETE /api/me/fcm-token` `{token}` (register / drop this device for push) | user |
| `PATCH /api/me` `settings.notifications: {newEpisodes, newSeries}` | user |
| `GET /api/notifications` → `{items, unread}`: announcements for everyone, plus new episodes of your favorites; `POST /api/notifications/read` | optional / user |
| `POST /api/internal/cron` with header `X-Cron-Secret: $CRON_SECRET`: publishes due scheduled episodes | secret |
| `GET /s/series/:id`, `/s/read/:id`, `/s/watch/:id` (no `/api`): share page with Open Graph tags that opens `fap://…` | – |
| `GET /api/admin/stats?days=7..365` (default 30): totals, daily series, top series, top-rated and most-read episodes | admin |
| `GET /api/admin/reports?status=open\|resolved\|dismissed`, `POST /api/admin/reports/:commentId/resolve` `{action: dismiss\|hide\|delete, banAuthor?}` | admin |
| `GET /api/admin/comments?search=&hidden=&episodeId=&userId=`, `PATCH /api/admin/comments/:id` `{isHidden}`, `DELETE /api/admin/comments/:id` | admin |
| `GET /api/admin/users?search=&banned=`, `PATCH /api/admin/users/:id/ban` `{banned}`: a ban signs the user out everywhere and drops their push tokens | admin |
| `GET /api/admin/notifications`, `POST /api/admin/notifications` `{title, body?, seriesId?, episodeId?}` (broadcast), `GET /api/admin/notifications/status` | admin |
| `PATCH /api/admin/episodes/:id` `{publishAt}`: a future time makes the episode `scheduled`; `null` cancels | admin / ingest key |

**What sends a notification:** publishing an episode (now or by schedule) notifies readers who favorited the series (`newEpisodes` setting). The first published episode of a series also announces the series to everyone once (`newSeries`). Admin broadcasts go to everyone. Each one is stored for the in-app inbox (guests see the announcements to everyone). Push goes only to signed-in Android devices, and only when Firebase is set up; tokens FCM rejects are removed.

**Scheduled publishing:** the API checks for due episodes every minute. Free hosts (e.g. Render) sleep when idle, so also point a free pinger at the cron endpoint, which also wakes the server:

1. Set `CRON_SECRET` in `.env` (`node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`).
2. On [cron-job.org](https://cron-job.org) (free), create a job: URL `https://<your-api>/api/internal/cron`, method POST, every 5–15 minutes, header `X-Cron-Secret: <the secret>`.

**Push notifications (Firebase Cloud Messaging, free):**

1. [console.firebase.google.com](https://console.firebase.google.com) → Add project (Analytics not needed).
2. Project settings → General → Add app → Android, package name `com.fap.reader` → download `google-services.json` into `mobile/` (next to `app.config.ts`).
3. Project settings → Service accounts → Generate new private key. Put the JSON file somewhere outside the repo and set `FCM_SERVICE_ACCOUNT_JSON=C:/path/to/key.json` (or paste the JSON on one line).
4. Restart the API; `GET /api/admin/notifications/status` (and the admin Notifications page) then reports push as configured. The mobile app needs a dev build to receive push (see mobile/README.md).

Without `FCM_SERVICE_ACCOUNT_JSON`, nothing is pushed: the API logs `[push] not configured: would send …`, and the inbox works as usual. Both Firebase files are git-ignored; never commit them.

### Added in Phase 4 (polish)

| Method & path | Auth |
|---|---|
| `POST /api/episodes/:id/read` `{localDate: YYYY-MM-DD}` → `{streak}`: the app calls it once per day when a reader opens an episode. The phone's local date counts (accepted within −2…+1 days of the server's UTC date); the next day adds 1, a gap restarts at 1 | user |
| `GET /api/me/badges?localDate=` → `{streak, stats, badges}`: 10 badges (first episode; 3/7/30-day streak; 10/50/100 episodes; a finished series; first comment; first rating). Earned badges are stored with their date and never taken back | user |
| `DELETE /api/me` `{password}`: deletes the account right away (see below). Wrong password → 403; admin accounts → 403 | user |
| `GET /api/series/:id/recommendations?limit=1..20` (default 10): published series sharing genres (most shared first, then most read), topped up with popular series | – |
| `GET /api/pages/:key` (`about`, `terms`, `privacy`, `contact`) → `{key, title, body, contactEmail, updatedAt}`; built-in text until edited (`updatedAt: null`) | – |
| `GET /p/:key` (no `/api`): the same page as a small web page. Use `https://<your-api>/p/privacy` as the privacy-policy URL in the Play Console | – |
| `GET /p/delete-account` (no `/api`): how to delete an account in the app, or without it by emailing the Contact page's feedback address (deleted within 30 days), plus what is deleted and kept. Use it as the account-deletion URL in the Play Console | – |
| `DELETE /api/admin/users/:id`: deletes a reader account and all its data, exactly like `DELETE /api/me` (for deletion requests sent by email). Admin accounts → 403; the ingest key → 403 (needs a signed-in admin) | admin |
| `GET /api/admin/pages`, `PUT /api/admin/pages/:key` `{title, body (≤50k), contactEmail?}`, `POST /api/admin/pages/:key/reset` (back to the built-in text; keeps the contact email) | admin |

**Page formatting** (the same in the app and on `/p/:key`): `#`, `##`, `###` headings; lines starting with `-` or `*` are list items; `**bold**`; web addresses and email addresses become links; an empty line starts a new paragraph. HTML is never interpreted. The default Terms and Privacy texts describe what this app actually collects, but they are a starting point, not legal advice.

**Account deletion** removes: the user document (with sessions, push tokens, streak, badges, settings), progress, favorites, likes (episode counts go down), ratings (averages recomputed), reports they sent, and their comments. A top-level comment that other readers replied to becomes an empty "Comment deleted" placeholder without an author, so the replies keep their thread; it no longer counts in the episode's comment total, and open reports on it are closed. The user is also removed from other readers' block lists.

### Age gate (mature series)

| Method & path | Auth |
|---|---|
| `POST /api/auth/register` now requires `dateOfBirth: 'YYYY-MM-DD'`; under 13 → 400 | – |
| `PATCH /api/me` `{dateOfBirth}`: only while it's empty (accounts made before the age gate); a different value later → 409. `{settings: {showMature}}`: turning it on needs a date of birth (400) and age 18+ (403); admins are exempt. `GET /api/me` adds `dateOfBirth`, `isAdult`, `canSeeMature` | user |
| `PATCH /api/admin/users/:id/date-of-birth` `{dateOfBirth: 'YYYY-MM-DD' \| null}`: correct or clear a reader's date of birth. `GET /api/admin/users` adds `dateOfBirth`, `age`, `showMature` | admin |
| `isMature` on `POST/PATCH /api/admin/series` and on every series in responses | admin |

A series with `isMature: true` (and its episodes) is only visible to admins, the ingest key, and signed-in readers aged 18+ who turned on `settings.showMature` (`src/services/matureContent.ts`, checked once per request). Everyone else doesn't get it from home, search, genres, recommendations, favorites, continue/history or the inbox, and gets **403 `{details: {code: 'MATURE_CONTENT'}}`** from the series, episode, comment, like and rating endpoints. Push notifications about a mature series only go to readers who may see it. Share pages show "Mature content (18+)" without the title or cover. Ages are computed in UTC from the date of birth.

### Production

See [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md) (Render + Atlas + B2). Create the production admin from your PC with `npm run seed -- --admin-only` (with `MONGO_URI` in `.env` set to the Atlas string): it shows the target `host/db`, asks for the email and a hidden password (typed twice), never prints the password, creates no sample series and refuses a short password or the dev default.

**Crash reporting (Sentry, free Developer plan, optional):**

1. [sentry.io](https://sentry.io) → create a project of type *Node.js* (and one of type *React Native* for the app).
2. Copy the DSN into `SENTRY_DSN=` in `.env` and restart the API. Without it, nothing is sent.
3. Only server errors (5xx) are reported, with the method and the path without the query string. Request bodies, cookies, auth headers, query strings and user details are removed before sending (`src/services/monitoring.ts`). Performance tracing is off, so the free quota goes to errors.

### Password-reset email (SMTP)

Any free SMTP works. Set these in `.env`:

| Provider | Settings |
|---|---|
| **Brevo** (300 emails/day free) | `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_USER=<your Brevo SMTP login>`, `SMTP_PASS=<SMTP key>`, `MAIL_FROM="FAP <you@yourdomain>"` |
| **Gmail** (needs 2-step verification) | `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=you@gmail.com`, `SMTP_PASS=<16-char app password>` |

With `SMTP_HOST` empty in development, the email (including the code) is printed to the API log. In production without SMTP the request still succeeds, but an error is logged and no email is sent.
