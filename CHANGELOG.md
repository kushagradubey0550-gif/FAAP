# Changelog

## Ingest without Backblaze B2 Class B/C calls (2026-12-15)

### Why
The first production ingest used about 3,580 Class B calls for 23 episodes, over B2's free 2,500 a day. Each episode's `/uploads/complete` sent a HeadObject for every page and thumbnail to check it existed (2 per page + 1), then the same again to add up sizes: about **4 Class B per page**. Once B2 started refusing them, completes failed with 500, and their retries spent more.

### Backend
- `/uploads/complete` takes each file's size from the uploader. With sizes it makes **no storage reads**; without them (older clients) it checks each file once and saves the sizes it found.
- Sizes are saved with each page, thumbnail, cover and banner, so `recompute*Bytes` and usage need no storage calls (older records without sizes are checked once).
- New `POST /admin/series/:id/image/presign` and `/image/complete`: covers and banners go straight to storage (no media through the API).
- Every response has `X-Storage-Calls: A=…;B=…;C=…` (calls that request made, by B2 class).
- Reading needs no API storage calls at all: listing and signing URLs are local. The phone downloads each page, cover and thumbnail from B2 once (1 Class B each) and then uses its disk cache.

### Ingest CLI
- Sends page, thumbnail and video sizes to `complete`; resizes the cover itself and uploads it with a presigned PUT.
- Daily B2 budget in the state file (GMT day): PUTs count as Class A, and API-side calls come from `X-Storage-Calls`. Stops cleanly at 2,000 Class B or Class C (`B2_DAILY_LIMIT_B` / `_C`) with "run again after 5:30 AM IST". Also stops if B2 reports a cap is reached.
- API calls run one at a time with `API_DELAY_MS` (300 ms) between them, and retry with backoff (5, 15, 30, 60, 90 s) on network errors, 429 (honours `Retry-After`) and 5xx.
- New `status` (database only, no B2 calls) and `budget [--set B=…,C=…]` commands. `verify` shows its Class B cost, needs `--yes`, and refuses when today's budget can't cover it.
- The state file write retries on Windows `EPERM`/`EBUSY` (antivirus or indexer briefly locking it), which had failed 3 episodes.

### Tests
- Backend 119/119: `complete` with sizes sends `X-Storage-Calls: A=0;B=0;C=0` (without: `B=5` for 2 pages); direct cover upload makes no reads; the driver counts PUT as A, HEAD as B, listing as C, and presigning as nothing.
- Ingest 15/15.

### How to test
```bash
cd backend && npx jest tests/uploads.test.ts tests/s3Driver.test.ts
cd tools/ingest && npx tsx src/index.ts --env production budget
cd tools/ingest && npx tsx src/index.ts --env production status --series my-first-series
```

## Production admin creation without exposing the password (2026-12-14)

- `npm run seed -- --admin-only` now asks for the admin email and password in the terminal (password hidden, typed twice) instead of needing them on the command line, where they ended up in shell history.
- It never prints a real password (only the dev default `admin12345` is still echoed by the plain dev seed). Before, it printed `email / password` on success.
- It prints `Target database: <host>/<db>` (no credentials) before asking, so you can stop if it points at the wrong cluster or database.
- With `--admin-only`, the dev defaults copied from `.env.example` (`admin@fap.local` / `admin12345`) count as "not set" and trigger the prompt. `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` set to real values still work.
- Refuses mismatched passwords, passwords under 12 characters, the dev default and an invalid email. Without a terminal (CI, mintty) it stops and says to set the env vars.

### How to test
```bash
cd backend
MONGO_URI=mongodb://127.0.0.1:27017/fap_seedtest npm run seed -- --admin-only   # asks; prints "(password not shown)"
# then drop the throwaway db: mongosh fap_seedtest --eval "db.dropDatabase()"
```

## Tested against a real Backblaze B2 bucket (2026-12-14)

- **Storage driver suite against the real B2 bucket:** 10/10 pass. That covers presigned GET, range requests, streamed upload, presigned PUT, multipart through presigned part URLs with abort, and `Content-MD5` deletes.
- **Fix: presigned PUT now signs `Content-Type`.** The AWS SDK leaves it unsigned by default, so B2 (and R2) accepted an upload with a different type than requested; a leaked upload URL could store e.g. `text/html`. Clients already send the exact type, so nothing else changes. The test checks `X-Amz-SignedHeaders=content-type;host`, and on real providers that a wrong type is refused.
- **Fix: endpoint values.**
  - `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` without a scheme get `https://` (B2 shows `s3.<region>.backblazeb2.com`).
  - The API refuses to start when `S3_PUBLIC_ENDPOINT` is a localhost address while `S3_ENDPOINT` is a real bucket. Previously every signed link silently went to the local emulator.
- Comics-only sample series (`b2-demo`, 2 episodes) ingested into B2 through the local API, then:
  - `verify`: all files present.
  - Every page served by B2 is `200 image/webp`, decodes, and matches the PDF page with the same number (3/3, 4/4).
- `fap-ingest usage` shows the B2 allowance; it is computed from the local database's totals.
- Secrets scan: no `.env` or key files tracked or untracked-but-not-ignored, and no key patterns in committable files or in git history.

### How to test
```bash
cd backend && npx jest tests/s3Driver.test.ts            # emulator (S3_TEST_* unset)
# real bucket: export S3_TEST_ENDPOINT/S3_TEST_REGION/S3_TEST_BUCKET/S3_TEST_ACCESS_KEY/S3_TEST_SECRET_KEY first
cd tools/ingest && npx tsx src/index.ts usage
```

## Production storage: Backblaze B2, videos on YouTube (2026-12-13)

### Decision (owner, 2026-12-13)
- Cloudflare R2 needs a card, so production storage is **Backblaze B2** (10 GB free, no card) through its S3-compatible API.
- **Videos go to YouTube (Unlisted)** by default; comic pages and covers go to B2.
- R2 keeps working by changing env only.

### Backend
- **The storage driver is provider-neutral.** Everything comes from env:
  - `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY` (B2 keyID), `S3_SECRET_KEY` (B2 applicationKey), and `S3_FORCE_PATH_STYLE` (B2 accepts path-style and virtual-hosted).
  - Clients only get presigned GET, PUT and UploadPart URLs (never POST), with no checksum parameters.
- **B2 compatibility:**
  - The SDK's default CRC32 checksums were already off.
  - Calls that must carry a checksum (`DeleteObjects`, `PutBucketCors`) now send `Content-MD5` instead of `x-amz-checksum-crc32`, which B2 has rejected with "Unsupported header" (`src/services/storage/contentMd5.ts`).
- **`STORAGE_BUDGET_GB`** replaces `R2_BUDGET_GB`; the old name still works.
- **`STORAGE_PROVIDER`** (b2, r2 or s3) is detected from `S3_ENDPOINT`.
- `GET /admin/storage/usage` adds `provider` and, for B2, `freeEgressBytesPerMonth` (downloads are free up to 3× what you store per month). `GET /admin/config` adds `storageProvider`.
- `npm run storage:cors` works with B2 (S3 `PutBucketCors`). For this one command it can use a temporary admin key: `STORAGE_ADMIN_KEY_ID` / `STORAGE_ADMIN_SECRET`.
- **Storage driver tests** (10, up from 6):
  - Presigned PUT. Against a real provider it also checks that a wrong Content-Type is refused.
  - Multipart upload through presigned part URLs, with a range read across parts, and an abort (real providers only; the emulator has no abort).
  - The Content-MD5 swap.
  - Provider detection.
  - The whole suite runs against a real B2 bucket with `S3_TEST_*` and `S3_TEST_REGION`.

### Ingest CLI
- **`--env production`** reads `.env.production` (git-ignored) instead of `.env`. Every run prints `→ API <url> (<file>)` first.
- **`.env.production.example`** (new): production API URL, `DEFAULT_VIDEO_SOURCE=youtube`, and a separate resume-state file.
- **Where a video goes:** a `youtubeId` wins. Otherwise the episode's `"source"` in `ep-NNN.json` (`storage` or `youtube`), then `--source` for the run (`folder` and `video`), then `DEFAULT_VIDEO_SOURCE` (`storage` in `.env`, `youtube` in production).
- A YouTube episode without an id stops with the upload steps. Nothing is uploaded and the exit code is non-zero.
- **`usage`** labels videos as "storage" and, on B2, prints the free monthly download allowance with the comic reads and video views that fit. Folder mode warns before storing a video in B2.
- `.gitignore`: `.env.*` except `*.example`, and `.ingest-state*.json`.
- 6 new tests; 15 ingest tests in total.

### Docs
- `docs/DEPLOYMENT.md`:
  - **B2 setup:** account and region, private bucket, bucket-scoped application key, endpoint and region values, CORS through the S3 API with a temporary key.
  - The free-tier rules and what they mean for comics vs video.
  - A test command against the real bucket, and R2 as an alternative.
  - The ingest CLI with `--env production`.
  - A new **"Videos on YouTube"** section: Unlisted, allow embedding, copy the id, `ep-001.json`. YouTube doesn't allow sexually explicit content, and age-restricted videos don't play in embedded players.
  - New troubleshooting rows for B2 and YouTube.
- `render.yaml`: `S3_REGION` is now asked for (B2 region), `STORAGE_BUDGET_GB`, B2 hints.
- Backend README storage section (B2/R2 table), `backend/.env.example`, ingest README (production, YouTube steps), PROJECT.md §2, §10 and §14.

### Verified
- Backend: `tsc`, lint and all tests. Ingest: `tsc`, lint, 15 tests. Locally against the emulator:
  - `--env production` without the file prints a clear message.
  - `usage` shows "videos (storage)".
  - `folder --source youtube` on a video without an id stops with the instructions.
- **Not verified against a real B2 bucket** (no account yet). Run the S3 test suite against it once the bucket exists (command in `docs/DEPLOYMENT.md`, step 3).

### How to test
```bash
cd backend && npx jest tests/s3Driver.test.ts                       # 10 storage tests on the emulator
cd tools/ingest && npx jest                                         # 15 tests
cd tools/ingest && npx tsx src/index.ts --env production usage      # "copy .env.production.example …" until you create it
cd tools/ingest && npx tsx src/index.ts --dry-run --force folder --dir ../../content --only videos --source youtube   # asks for a youtubeId
# with a real bucket:
cd backend && S3_TEST_ENDPOINT=https://s3.<region>.backblazeb2.com S3_TEST_REGION=<region> S3_TEST_BUCKET=<bucket> \
  S3_TEST_ACCESS_KEY=<keyID> S3_TEST_SECRET_KEY=<applicationKey> npx jest tests/s3Driver.test.ts
```

## Running on a physical phone over USB (2026-12-08)

- **`npm run phone`** (in `mobile/`): finds adb and checks the phone shows as `device` (clear messages for unauthorized, missing or several devices). It runs `adb reverse` for every port the phone needs, starts Metro on `localhost` and opens the app in Expo Go. `npm run phone:reverse` only redoes the reverses, for after re-plugging the cable.
- The ports come from the config files, nothing is hard-coded:
  - Metro: `METRO_PORT` in `mobile/.env`.
  - API: `EXPO_PUBLIC_API_URL` in `mobile/.env`.
  - Storage emulator in signed media URLs: `S3_PUBLIC_ENDPOINT` in `backend/.env`.
  - `PUBLIC_BASE_URL`, if it's set to a localhost address.
- `mobile/.env.example` documents the USB, Wi-Fi and release values.
- **`RUN_ON_PHONE.md`** (new): the daily start commands, health checks, adding content, common errors and fixes, and the Wi-Fi alternative.

### Verified on a Realme RMX3940 (Android 16, Expo Go 58) over USB
- The app bundles over USB, and home covers and thumbnails load from the storage emulator.
- An adult test account with Show mature content on sees "My First Series" in Library (3 episodes, blurred 18+ cover).
- Comic episode 1 opened by deep link: the storage log shows all 31 page files served to the phone with status 200, requested in sequence while scrolling. The reader resumed at the saved page 17, and progress saves reached the API.
- Video episode 1: the player resumed at the saved 5:01 with a **206 range request** into the middle of the file, played on, and saved 5:22 back to the API.
- `--dry-run` after ingesting skips all 3 episodes as already ready.
- Mobile `tsc` and `expo lint` pass.

### How to test
```bash
cd mobile && npm run phone:reverse     # prints the 3 reverses, or a clear error if the phone isn't ready
cd mobile && npm run phone             # opens the app on the phone
adb reverse --list
```

## Ingest CLI: warn about misnamed files; content/ git-ignored (2026-12-08)

- **Ingest CLI:** PDFs and videos in `comics/` or `videos/` that aren't named `ep-<number>.<ext>` used to be skipped without a word, so a folder could scan as "0 comic(s), 0 video(s)". Each one is now listed with a warning (`⚠ skipped …: rename it to ep-<number>.pdf`). New test; 9 ingest tests in total.
- **`.gitignore`:** `/content/`, `tools/ingest/sample-content/` and `.ingest-state.json`, so ingested media and resume state are never committed.

### How to test
```bash
cd tools/ingest && npx jest                                        # 9 tests
cd tools/ingest && npm run ingest -- --dry-run folder --dir ../../content
```

## Age gate for mature series, and the free-hosting deployment guide (2026-12-06)

### Decisions (owner, 2026-12-06)
- **Hosting:** free tier: Render (API and admin), MongoDB Atlas M0, Cloudflare R2. No domain yet, so links use `fap://` deep links and the `onrender.com` share pages. The APK can be shared directly as an alternative to the Play Store.
- **Age gate:**
  - Date of birth is collected at signup; you must be **13+** to sign up.
  - Series get an `isMature` flag, enforced on the server.
  - Mature covers stay blurred until the reader taps them. The choice is **remembered per series** on the phone.
  - A "Show mature content" setting, **off by default**.
  - Accounts made before the age gate are **asked once** for their date of birth when they turn the setting on. Readers can't change it afterwards; an admin can.

### Backend
- `User.dateOfBirth` and `settings.showMature`; `Series.isMature`. `src/utils/age.ts` holds the age helpers (UTC), and `src/services/matureContent.ts` holds the gate, checked once per request.
- `POST /auth/register` requires `dateOfBirth` (under 13 → 400).
- `PATCH /me`:
  - `dateOfBirth` can only be set once (a different value later → 409).
  - `settings.showMature` needs a date of birth (400) and age 18+ (403).
  - The user object adds `dateOfBirth`, `isAdult` and `canSeeMature`.
- Mature series and their episodes are left out for guests, under-18s and adults with the setting off:
  - home, search, genres (now `optionalAuth`), recommendations, favorites, continue and history, and the inbox.
  - The series, episode, comment, like and rating endpoints return **403 `MATURE_CONTENT`**.
  - Push about a mature series only goes to readers who may see it.
  - Share pages show "Mature content (18+)" with no title or cover.
- Admin:
  - `isMature` on series create and update.
  - `PATCH /admin/users/:id/date-of-birth`.
  - The users list adds `dateOfBirth`, `age` and `showMature`.
- `npm run seed -- --admin-only` creates only the admin, for the production database, and refuses the default or a short password.
- The default Privacy Policy mentions the date of birth.
- `tests/matureContent.test.ts`: 11 new tests. 111 tests in total.

### Mobile
- **Sign up** has a date-of-birth field (DD / MM / YYYY) and is checked for 13+ before sending.
- **Settings → Content → Show mature content (18+)**:
  - Guests get a sign-in prompt.
  - Accounts without a date of birth go to a new one-time **Date of birth** screen.
  - Under-18s see the switch disabled.
- **Mature covers** are blurred with an "18+ · Tap to show" veil on home (featured, continue, latest), the library, series pages, episode rows, history, the inbox, downloads and up next. Tapping asks once per series and opens it. Reveals are cleared on sign-out and when the setting is turned off.
- Continue, history and downloads hide mature items when the setting is off.
- `app.config.ts` also reads `GOOGLE_SERVICES_JSON` (an EAS file variable), so push works in cloud builds even though `google-services.json` is git-ignored.
- `eas.json`: preview APKs now get a new version code on every build, so they update over the previous one.

### Admin panel
- Series form: a **Mature (18+)** checkbox. The series list shows an 18+ badge.
- Users: an **Age** column. Click it to correct or clear a date of birth. An 18+ badge marks readers who turned mature content on.

### Ingest CLI
- `series.json` accepts `"mature": true`. It is applied when the series is created, and updated on an existing series if it differs.

### Deployment
- **`docs/DEPLOYMENT.md`** (new) covers:
  - Atlas M0, R2 (bucket, token, CORS) and Render through the Blueprint.
  - Creating the production admin.
  - cron-job.org as the scheduler and wake-up pinger.
  - The ingest CLI against production.
  - Optional push, email and Sentry.
  - EAS builds against the deployed API.
  - **APK distribution:** hosting it (EAS link, or GitHub Releases on a separate public repo, since the code repo is private), installing, updates and signing, moving to Play later, and Android developer verification.
  - **Custom-scheme deep links** without a domain.
  - A smoke test and troubleshooting.
- **`render.yaml`** (new): the Blueprint for `fap-api` (Docker, free, `/health` check, R2 storage, server PDF processing off, secrets generated by Render) and `fap-admin` (static site, SPA rewrite).
- `PLAY_STORE_CHECKLIST.md`: the age gate is built, a Data safety row for date of birth, and the EAS file-variable commands for Firebase.
- PROJECT.md §3, §6, §7, §9, §12 and §14 are updated, plus the root, backend, admin and mobile READMEs.

### Verified
- **Backend:** `tsc`, lint, **111/111 tests**. **Admin:** `tsc`, lint, build. **Mobile:** `tsc`, `expo lint`. **Ingest:** `tsc`.
- **Local API:** a guest's `/api/series` leaves out the mature series, and `GET /api/series/<mature id>` as a guest returns 403.
- **Emulator (Expo Go):**
  - Signup shows the date-of-birth field and rejects under-13s.
  - New adult account: the mature series is hidden. After Settings → Show mature content, it appears blurred with "18+ · Tap to show". Tapping → "Show" opens it, and the cover stays revealed.
  - Turning the setting off hides it again, including from Continue.
- `seed --admin-only` refuses the default password, and with a strong one creates 1 user and 0 series (throwaway database).
- With `GOOGLE_SERVICES_JSON` set, `expo config` resolves `googleServicesFile` to it.
- `render.yaml` parses (2 services).
- Prettier on all new and changed source files (line endings kept).

### Not done yet (needs you)
- Creating the Atlas, Cloudflare, Render, cron-job.org and Expo accounts, and the first deploy and build. Follow `docs/DEPLOYMENT.md`.
- Flag mature series in admin before release.
- Not tested on the emulator: the one-time date-of-birth screen (needs an account without a date of birth, e.g. one made before today) and the guest prompt on the setting. Both are short; see "How to test".

### How to test
```bash
cd backend && npx jest tests/matureContent.test.ts          # age gate: 11 tests
cd backend && npm test                                       # all 111
# server gate by hand (API running, a series flagged Mature in admin):
curl -s "localhost:5000/api/series?limit=50" | grep -o '"title":"[^"]*"'      # mature series not listed for guests
curl -s -o /dev/null -w "%{http_code}\n" localhost:5000/api/series/<matureSeriesId>   # 403
curl -s localhost:5000/s/series/<matureSeriesId> | grep -o "<title>[^<]*"            # Mature content (18+)
# production admin creation (refuses the default password):
cd backend && MONGO_URI=mongodb://127.0.0.1:27017/fap_try npm run seed -- --admin-only
```
Admin panel: Series → edit → tick **Mature (18+)** → Save (an 18+ badge appears in the list). Users → click an age → enter a date or leave it empty to clear it.

In the app (Expo Go):
1. Sign up with a date of birth under 13 (refused). Then sign up as an adult; the mature series is not shown.
2. Profile → Settings → Show mature content → on → Home: the series is blurred → tap → **Show** → it opens, and the cover stays visible.
3. Turn the setting off: the series disappears again.
4. Sign out, then tap the setting as a guest: a sign-in prompt.
5. Sign in as an account without a date of birth (`asha@example.com` locally) → turn the setting on → the Date of birth screen.

Deploying: `docs/DEPLOYMENT.md` from step 1.

## Phase 4 (part 2): release build setup, app icon, Play Store checklist (2026-12-05)

Sets up the Android release build and everything the Play Store listing needs from the repo. Building and publishing need your Expo and Play accounts and a deployed API, so those steps are in the checklist, not done here.

### Decisions (owner, 2026-12-05)
- **Builds:** EAS Build free tier.
- **App icon:** generated (open book on the accent color); replace it any time.
- **Play Store:** a checklist now. **18+ content is possible**, so plan for a mature content rating and an age gate in the app (design not decided yet).

### Mobile
- `eas.json`: `preview` (internal `.apk`) and `production` (`.aab`, version code from EAS, auto-incremented). `eas submit` sends production builds to the internal testing track as a draft.
- `app.config.ts`: EAS builds stop early with a clear message (and the `eas env:create` command) unless `EXPO_PUBLIC_API_URL` is an `https://…/api` address. Local development is unchanged.
- `scripts/generate-icons.cjs`: app icon (1024), Android adaptive icon foreground, background and monochrome layers, favicon, Play icon (512) and feature graphic (1024×500), drawn with sharp. The adaptive icon background is the accent color.
- `store/PLAY_STORE_CHECKLIST.md`: accounts, EAS commands, build and test steps, Play App Signing, privacy and account-deletion URLs, Data safety answers, content rating and target audience notes for possible 18+ content, listing text drafts, screenshot sizes, and the 12-tester closed test that new personal Play accounts need.
- `EXPO_PUBLIC_SENTRY_DSN=` added to `.env.example`.

### Backend
- `GET /p/delete-account`: public account-deletion page for the Play Console (in the app: Profile → Delete account; without the app: email the Contact page's feedback address, deleted within 30 days; what is deleted and what is kept). The default Privacy Policy mentions the email route.
- `DELETE /api/admin/users/:id`: deletes a reader and all their data, same as `DELETE /api/me`. Refused for admin accounts and for the ingest key.
- 2 new tests (deletion page with and without a feedback email, admin delete with every refusal case). 100 tests in total.

### Admin panel
- Users → **Delete** for readers (not admins). You type the user's email to confirm; a mismatch deletes nothing.

### Docs
- PROJECT.md §7 (new routes) and §14 (decisions), backend, admin and mobile READMEs.
- Phase 4 files formatted with Prettier. Older files still have CRLF/format drift from before; left as is.

### Verified
- Backend: `tsc`, lint, 100/100 tests. Mobile: `tsc`, `expo lint`. Admin: `tsc`, lint, build.
- `EAS_BUILD_PROFILE=production npx expo config` fails without the URL and resolves with `https://api.example.com/api`; plain `npx expo config` is unaffected.
- `/p/delete-account` returns 200 HTML with all four sections.
- Admin (Edge, headless): a throwaway reader's Delete button with the wrong email → "nothing was deleted"; with the right email → row gone, notice shown, the login returns 401; admins have no Delete button.
- All generated PNGs checked by eye.

### Not done yet (needs you)
- Hosting the API (open in PROJECT.md §14). Release builds need its https address.
- `eas login` / `eas init` / the first build, the $25 Play developer account, screenshots from real content.
- Age-gate design for mature series.

### How to test
```bash
cd mobile && node scripts/generate-icons.cjs                       # rewrites icons and store graphics
cd mobile && EAS_BUILD_PROFILE=production npx expo config            # should fail: asks for EXPO_PUBLIC_API_URL
cd mobile && EAS_BUILD_PROFILE=production EXPO_PUBLIC_API_URL=https://api.example.com/api npx expo config --type public   # resolves
curl -s localhost:5000/p/delete-account | head -40                 # or open http://localhost:5000/p/delete-account
cd backend && npx jest tests/phase4.test.ts
```
Admin panel: register a throwaway reader in the app, then Users → Delete → type a wrong email (nothing happens) → Delete → type the right email.

When you have an Expo account and a deployed API: follow `mobile/store/PLAY_STORE_CHECKLIST.md` sections 2–3 (`eas build -p android --profile preview` gives an installable APK).

## Phase 4 (part 1): streaks and badges, recommendations, onboarding, pages, account deletion, performance, crash reporting (2026-12-05)

Phase 4 of `PROJECT.md`, everything except the release build (next step). Everything runs on free tiers. Nothing heavy runs on the backend.

### Decisions (owner, 2026-12-05)
- **Guest reads stay uncounted** (reads = signed-in readers' first open of an episode).
- **Badges:** a standard set of 10, computed on the server, shown on Profile with a "Badge earned" banner. A streak day counts when a signed-in reader opens an episode, by the phone's local date.
- **Account deletion:** everything is deleted right away after re-entering the password. Replies other readers wrote stay, under a "Comment deleted" placeholder.
- **Contact / feedback:** an email link. The address is set in admin; "Send feedback" opens the email app with the app version and phone model.
- **Crash reporting:** Sentry on the mobile app and the backend, built now, switched on by adding DSNs (free Developer plan). No personal data is sent.
- **Monetization:** not built.

### Backend
- Streaks and badges: `POST /episodes/:id/read {localDate}`, `GET /me/badges`. User gets `badges [{key, earnedAt}]`; `streak.lastReadDate` is a calendar day. Dates within −2…+1 days of the server's date are accepted (time zones); an older day never changes the streak.
- `GET /series/:id/recommendations`: shared genres, then reads; topped up with popular series.
- Static pages: new `StaticPage` model (`about`, `terms`, `privacy`, `contact`) with built-in default texts written to match what the app collects. `GET /pages/:key`, admin `GET/PUT /admin/pages`, `POST /admin/pages/:key/reset`, and public web pages at `GET /p/:key` (Play Store privacy URL). A small safe formatter (headings, lists, bold, links; no HTML).
- `DELETE /me {password}`: deletes the user and their likes, ratings, comments, reports, progress and favorites, fixes counts and averages, and removes them from block lists. Top-level comments with replies from others become placeholders (`Comment.deletedAt`, no `userId`, empty text). Admin accounts can't be deleted this way.
- Sentry (`@sentry/node`): off unless `SENTRY_DSN` is set; only 5xx errors; bodies, cookies, auth headers, query strings and user details are stripped; tracing off.
- Tests: `phase4.test.ts` (98 tests in total).

### Admin panel
- New **Pages** screen: edit About, Contact (with the feedback email), Terms and Privacy, a formatting guide, *Reset to default*, *Open public page*, and a warning before leaving unsaved changes.

### Mobile
- **Onboarding** on first launch (guests only): 3 slides ending with *Create a free account* / *Start reading as a guest* / *I already have an account*.
- **Streak card** on Profile and a **Streak & badges** screen; a "Badge earned" banner at the top when a badge is earned (also after rating, commenting or finishing an episode). Days opened offline are sent later (up to 3).
- **More like this** row at the end of series pages.
- **Pages:** About, Contact & feedback (*Send feedback* email), Terms of Use, Privacy Policy under Profile; Terms/Privacy links on Register.
- **Delete account** screen (password + confirmation), then back to guest mode. Comments show the "Comment deleted" placeholder.
- **Splash screen** (new `assets/splash-icon.png`) held until saved data is loaded; a **crash screen** with *Restart the app*.
- **Performance:** covers and thumbnails are cached by their storage path instead of the signed URL, so they stay cached when URLs are re-signed (new `utils/imageSource.ts`). The readers already used stable cache keys and windowed lists. The React Compiler already memoizes list rows.
- **Sentry** (`@sentry/react-native`): off unless `EXPO_PUBLIC_SENTRY_DSN` is set; no user details, no screenshots, query strings stripped.

### Fixed
- Docs: the comment report reason is `abuse` (shown in the app as "Harassment or hate"), not `harassment`, in PROJECT.md §6 and backend/README.md.

### Verified (Android emulator, Expo Go, local API + S3 emulator)
- Onboarding: slides, *Create a free account* → Register; Terms/Privacy links open the pages.
- A new account's guest progress merged; opening a video sent `POST /episodes/:id/read` and the streak became 1. Badges were earned for first episode, first rating and first comment; the "Badge earned · First comment" banner appeared and opened Streak & badges.
- Streak & badges screen: 1 day, best 1, 3 episodes finished, 3/10 badges, progress bars on the rest.
- About and Contact pages; after setting a feedback email in admin, *Send feedback* opened the email app.
- More like this on Skyline Couriers (Ronin, Ingest Demo); tapping one opens its page.
- Delete account: wrong password → "Incorrect password" (account kept); correct password → "Account deleted", the app back in guest mode, login refused, the episode's rating gone, and the comment shown as "Comment deleted" with the other reader's reply still under it.
- Admin Pages (headless Edge): edit → save → public page shows it; unsaved-changes warning; *Reset to default*.
- Sentry with a DSN pointed at a local test listener (nothing sent to sentry.io): the app runs in Expo Go and an error report arrived with the release and device model, and without user, IP, email, tokens or URL signatures. The app also runs normally with no DSN.
- Request timings: first sync after sign-up ~50 ms (a one-off 2.4 s seen earlier was a dev-machine stall). Logins take ~0.6 s because of bcrypt (expected).
- Checks: backend `tsc`, lint, 98/98 tests; mobile `tsc`, `expo lint`, `expo-doctor` 20/20; admin `tsc`, lint, build.

### How to test
```bash
cd backend && npm run dev:s3      # storage emulator (terminal 1)
cd backend && npm run dev         # API (terminal 2)
cd admin && npm run dev           # admin panel, http://localhost:5173 (terminal 3)
cd mobile && npx expo start       # Metro (terminal 4), then open in Expo Go
cd backend && npm test            # includes phase4.test.ts
```

**In the app:**
- First launch (or after clearing Expo Go's data): onboarding → *Create a free account*.
- Sign in, open any episode → Profile shows "1-day streak". Finish an episode, rate one, post a comment → a "Badge earned" banner each time; tap it → Streak & badges.
- Open a series and scroll to the end → *More like this*.
- Profile → About / Contact & feedback / Terms / Privacy. Set a feedback email in admin → Pages → Contact, then pull down on the Contact page → *Send feedback*.
- With a throwaway account: Profile → Delete account → wrong password first, then the right one.

**Admin panel:** Pages → edit About → *Save* → *Open public page* → *Reset to default*.

**With curl** (Git Bash):
```bash
TOKEN=$(curl -s localhost:5000/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"YOUR_EMAIL","password":"YOUR_PASSWORD"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.accessToken')
curl -s -X POST localhost:5000/api/episodes/EPISODE_ID/read -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d "{\"localDate\":\"$(date +%F)\"}"
curl -s "localhost:5000/api/me/badges?localDate=$(date +%F)" -H "Authorization: Bearer $TOKEN"
curl -s "localhost:5000/api/series/SERIES_ID/recommendations?limit=5"
curl -s localhost:5000/api/pages/privacy
start http://localhost:5000/p/privacy        # public web page (Windows; or open it in a browser)
curl -s -X DELETE localhost:5000/api/me -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"password":"YOUR_PASSWORD"}'   # deletes the account!
```

**Crash reporting:** create free Sentry projects (Node.js and React Native), set `SENTRY_DSN` in `backend/.env` and `EXPO_PUBLIC_SENTRY_DSN` in `mobile/.env`, restart the API and `npx expo start --clear`. See backend/README.md and mobile/README.md.

## Phase 3: push and scheduling, downloads, likes/ratings/comments, moderation, deep links, analytics (2026-12-05)

Phase 3 of `PROJECT.md`. Everything runs on free tiers. Downloads come straight from storage, and nothing heavy runs on the backend.

### Decisions
- **Push:** built now; Firebase gets added later (owner's choice). The server, inbox and app code are done. Real delivery starts once `FCM_SERVICE_ACCOUNT_JSON` (backend) and `google-services.json` (mobile, dev build) are added. Until then the API logs what it would send. Push is Android-only for now and goes to signed-in readers; guests use the in-app inbox.
- **Downloads:** comics and R2 videos only (owner's choice). YouTube episodes are never downloadable. Each episode row shows its size, and Settings shows the total.
- **Comments:** one level of replies, 1000 characters, profanity masked. 3 open reports auto-hide a comment until a moderator reviews it (`COMMENT_AUTO_HIDE_REPORTS`). Readers can block other readers.
- **Ban** signs the user out on every device and drops their push tokens.
- **Scheduling:** an in-process check runs every minute, plus `POST /api/internal/cron` for a free pinger (cron-job.org) because free hosts sleep.
- **Sharing:** the backend serves small share pages (`/s/...`) with Open Graph tags that open `fap://` links. Verified Android App Links need a real domain, so they wait for deployment.
- **Analytics:** "reads" count signed-in readers' first open of each episode (same rule as Phase 2). Guests aren't counted.

### Backend
- New models: `Like`, `Rating`, `Comment`, `Report`, `Notification`, `DailyStat`. User gets `fcmTokens` (hidden), `settings.notifications {newEpisodes, newSeries}`, `blockedUserIds`, `notificationsReadAt` and `lastActiveAt`. Series gets `announcedAt`; Episode gets `publishAt`, `pagesBytes` and `commentCount`.
- Likes, ratings (1–5, average kept on the episode), comments with replies, reporting, blocking. `GET /episodes/:id` returns `engagement`, and episode lists return `downloadBytes`.
- Notifications: an inbox (`GET /notifications`, `POST /notifications/read`); FCM HTTP v1 via `firebase-admin`, which removes tokens FCM rejects; device token register/unregister. Publishing an episode notifies favorites; the first episode of a series announces it once; admins can broadcast.
- Scheduler (`jobs/scheduler.ts`) and `POST /internal/cron` (constant-time secret check).
- Admin: `stats`, `reports` + resolve, `comments` moderation, `users` + ban, `notifications`; schedule through `PATCH /admin/episodes/:id {publishAt}`.
- Share pages `GET /s/series|read|watch/:id`.
- `DailyStat` counters (reads, new users, active users, comments, likes) are updated as things happen, so the dashboard never scans big collections.
- Tests: `engagement.test.ts` and `notifications.test.ts` (89 tests in total).

### Admin panel
- Dashboard analytics (7/30/90 days), **Moderation**, **Users**, **Notifications** pages, and a *Schedule for* control on unpublished episodes. Details in admin/README.md.

### Mobile
- Like / rate / comment / share bar on the video screen and on the comic end card. A Comments screen with replies, report, block and delete; Profile → Blocked users.
- Notifications screen and a bell with an unread badge on Home; notification toggles in Settings. Push registration and tap handling run only in a dev build (skipped in Expo Go).
- Downloads: a button with size and progress on episode rows, a Downloads screen, and the total in Settings. Downloaded episodes open from local files and work offline.
- Deep links `fap://series|read|watch/:id`, `fap://notifications`, `fap://home`, including from a push tap on a cold start; system share sheet.

### Verified (Android emulator, Expo Go, local API + S3 emulator)
1. **Like and rate** video Ep 2 → the heart count and "4.0 · 1 rating" update and are saved on the server.
2. **Comments** (as two accounts):
   - post, reply, and delete your own comment;
   - on someone else's comment: *Report…* → reason → "Thanks for reporting", then *Block* → their comment and reply disappear; Profile → Blocked users → *Unblock* brings them back.
3. **Admin:**
   - the report shows up in Moderation;
   - a broadcast from the admin panel appears in the app inbox with a "1" badge, and tapping it opens the linked video.
4. **Settings → Notifications** toggles are saved to the account.
5. **Downloads:**
   - The comic row shows 48.2 KB and the R2 video 21.5 MB, with a progress ring. The YouTube episode has no button.
   - The Downloads screen shows "2 episodes · 21.6 MB".
6. **Offline** (API and storage unreachable): the downloaded comic reads all pages and the video plays, marked "Downloaded".
7. **Deep links:** `exp://…/--/series|read|watch/<id>`, `/notifications` and `/home` each open the right screen. The share sheet carries the share-page link, and that page has `og:title` and the `fap://` link.
8. **Checks:**
   - backend `tsc`, `eslint`, tests (89/89);
   - mobile `tsc`, `eslint`, `expo-doctor` (20/20);
   - admin `typecheck`, `lint`, `build`.

Fixed during the emulator run:
- Video autoplay-next kept counting down while the Comments screen was open, then replaced it. The countdown now pauses while the video screen isn't focused.
- Deep links did nothing in Expo Go: the linking prefix came out as `fap:///` there. `exp://host/--/path` URLs are now converted to `fap://path` before routing.
- The comment composer sat right on the keyboard (Android edge-to-edge). It now keeps a gap when the keyboard is open.
- Blocking someone hid their reply, but the parent comment still said "View 1 reply". Reply counts now leave out blocked people's replies (with a test).
- The bell badge only refreshed every 5 minutes. It now refreshes when Home comes back into view and when the app returns to the foreground.
- Opening the inbox cleared the unread dots before you could see them. Now only the badge clears; the dots stay until the next refresh.
- `npx tsc` failed on `app.config.ts` (TypeScript 6 no longer loads Node types by default). Added `@types/node` and a reference.

### How to test
```bash
cd backend && npm run dev:s3      # storage emulator (terminal 1)
cd backend && npm run dev         # API (terminal 2)
cd admin && npm run dev           # admin panel, http://localhost:5173 (terminal 3)
cd mobile && npx expo start       # Metro (terminal 4), then open in Expo Go
cd backend && npm test            # 89 tests, includes engagement + notifications/scheduling
```

**In the app** (signed in):
- Open a video → like, give stars, tap the comment icon, post a comment, reply to it, then long-press it → *Delete*.
- Sign in as a second account → ⋯ on the first account's comment → *Report…* / *Block user*. Unblock in Profile → Blocked users.
- On a series page, tap the download arrow on a comic and an uploaded video → Profile → Downloads. To test offline on the emulator, run `adb reverse --remove tcp:5000` and `adb reverse --remove tcp:4569`, then open the downloaded episodes. Restore with `adb reverse tcp:5000 tcp:5000` and `adb reverse tcp:4569 tcp:4569`.
- Tap the share icon. Open the link in a browser, e.g. http://localhost:5000/s/series/SERIES_ID.

**Deep links on the emulator** (Expo Go):
```bash
adb shell am start -a android.intent.action.VIEW -d "exp://127.0.0.1:8081/--/series/SERIES_ID"
adb shell am start -a android.intent.action.VIEW -d "exp://127.0.0.1:8081/--/watch/EPISODE_ID"
adb shell am start -a android.intent.action.VIEW -d "exp://127.0.0.1:8081/--/notifications"
```
On a phone, use the `exp://<LAN-IP>:8081/--/...` address Metro prints.

**Admin panel:**
- Dashboard: switch 7/30/90 days.
- Moderation: resolve the report → *Dismiss*, *Hide* or *Delete*.
- Users: ban, then unban; the banned reader is signed out in the app.
- Notifications: *Send to everyone*; it appears under the bell in the app.
- Episode page of an unpublished episode: *Schedule for* about 2 minutes ahead. Within a minute of that time it's published, and readers who favorited the series get it in their inbox.

**With curl** (Git Bash):
```bash
TOKEN=$(curl -s localhost:5000/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"YOUR_EMAIL","password":"YOUR_PASSWORD"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.accessToken')
curl -s -X POST localhost:5000/api/episodes/EPISODE_ID/like -H "Authorization: Bearer $TOKEN"
curl -s -X PUT localhost:5000/api/episodes/EPISODE_ID/rating -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"value":5}'
curl -s -X POST localhost:5000/api/episodes/EPISODE_ID/comments -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"text":"Great episode"}'
curl -s "localhost:5000/api/episodes/EPISODE_ID/comments"
curl -s -X POST localhost:5000/api/comments/COMMENT_ID/report -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"reason":"spam"}'
curl -s localhost:5000/api/notifications -H "Authorization: Bearer $TOKEN"
```

**Cron endpoint:** set `CRON_SECRET=<at least 16 chars>` in `backend/.env`, restart the API, then:
```bash
curl -s -X POST localhost:5000/api/internal/cron -H "X-Cron-Secret: <the secret>"   # → {"success":true,"data":{"published":N}}
```

**Real push:** see backend/README.md → *Push notifications*, and mobile/README.md → *Notifications* (needs `npx expo run:android` with JDK 17).

## Addendum Step 5: Phase 2, reader accounts, progress sync, favorites, search, themes (2026-12-05)

Phase 2 of `PROJECT.md`, adapted for video. **Done when** (*sign up, read, close the app, resume from the same page on another device*) is verified below.

### Decisions
- **Password reset:** a 6-digit code emailed over any free SMTP (owner's choice). Without SMTP in development, the email is printed to the backend log.
- **Guests** keep progress and favorites on the device. At sign-in or sign-up they're merged into the account. **Sign-out** removes the account's progress and favorites from the device (they stay in the account); settings stay.
- **Conflicts:** per episode, the newest save wins (client `updatedAt`, clamped to server time).
- **Reads** are counted once per signed-in reader per episode, on their first progress save.
- **Reader mode:** a switch made in the reader for a series wins over the global Settings choice, which wins over the series default.
- **Avatar upload** is deferred (initials are shown). The reader and video player stay dark in the light theme.

### Backend
- Auth: `POST /auth/register`, `/auth/forgot-password`, `/auth/reset-password`; `PATCH /me` (name, settings). The reset code is hashed (HMAC). It expires after 15 minutes, locks after 5 wrong tries, can be re-sent once a minute, and gives the same reply for unknown emails. A reset signs out every device.
- Progress: `PUT /progress/:episodeId` for comics (page) and videos (seconds), `POST /progress/sync` (batch, newest wins, `since` for incremental pulls), `GET /progress/continue`, `GET /history?type=`. `GET /episodes/:id` now returns the reader's `progress`.
- Favorites: `GET /favorites`, `POST/DELETE /favorites/:seriesId`, `POST /favorites/sync`. `GET /series/:id` returns the real `isFavorite`.
- Catalog: `GET /genres`; `GET /series` adds `type=comic|video` and `ids=`.
- Models:
  - New `Favorite` model.
  - `Progress.contentType`.
  - User settings gain `autoplayNext` and `dataSaver`.
  - Hidden `passwordReset` field on the user.
- New mail service (nodemailer) with SMTP settings in `.env.example`.
- 14 new tests (`tests/readerAccounts.test.ts`): **64/64 pass**.
- Small fix: the `jest.config.js` transform regex had a no-op escape (`'\.ts$'` → `'\\.ts$'`).

### Mobile
- **Tabs:** Home, Library, **Favorites**, **History**, **Profile** (Ionicons). **Sign in / Create account / Reset password** open as modals; **Settings** is a stack screen.
- **Library:** debounced title search, All / Comics / Videos, a filter panel (status, genre from `/genres`) with an active count and *Clear filters*, sort Latest / Popular / A–Z, empty states.
- **Favorites:** a heart in the series header; works for guests; a sign-in banner for guests.
- **History:** every comic and video, newest first, filter by type, progress bar, "Page 3 of 4" / "2:10 left" / *Watched*, relative time. Pull to refresh syncs.
- **Profile:** a guest card (sign in / create account) or the account card with an editable name, stats (comics read, videos watched, favorites), links, and *Sign out* with a confirmation.
- **Settings:** theme dark / light / system; reading mode and direction (or series default); autoplay next video; data saver (skips next-episode prefetch); clear image cache; version. Saved to the account when signed in.
- **Light theme** across all browsing screens (`makeStyles` / `useColors`); `userInterfaceStyle: automatic`.
- **Sync service** (`src/services/account.ts`):
  - Progress changes are pushed after about 2 s.
  - A full sync runs at sign-in, app start and every return to the foreground.
  - Settings sync through `PATCH /me`.
- **Session handling:** tokens live in SecureStore, and the access token refreshes automatically on a 401.
- **Resume:** the reader and the video player start from the newer of the device's save and the account's, fetched fresh on open when signed in.
- The progress store migrated `positionSec` → `lastPositionSec` (existing device data kept).
- New dependencies (all in Expo Go): `expo-secure-store`, `@expo/vector-icons`, `expo-font`.

### Verified (Android emulator, Expo Go, local API)
1. **Sign up** in the app → the guest's 4 progress entries and settings appear on the account (`GET /history`, `GET /me` with curl).
2. **Second device** (curl `PUT /progress`): page 2 → History shows *Page 2 of 4* after pull to refresh.
3. **Done-when:**
   - Signed out (the device's History emptied), and the "other device" moved the comic to page 3.
   - Signed back in: everything came back.
   - Opening the comic resumed on **Page 3 / 4**.
4. Another save from the "other device" (page 2), then *Continue reading* on the series page opened **Page 2 / 4**.
5. **Favorite** heart → favorite saved on the server and listed in the Favorites tab.
6. **Light theme** → applied app-wide and saved to the account (`theme: light`).
7. **Search and filters** → *Ingest* finds 1 series; Videos + Action shows *No matches*, the same as the API.
8. **Forgot password:**
   - The code arrived in the API log, and entering it with a new password signed the app in.
   - The old password now returns 401 and the new one 200.
9. Mobile `tsc`, `eslint` and `expo-doctor` (20/20) are clean; backend `tsc`, `eslint` and tests (64/64) are clean.

Fixed during the emulator run:
- Opening an episode used the cached copy of the account's progress (30-min episode cache), so a newer page from another device was ignored. Signed-in readers now refetch on open; pages stay cached by key, so it's one small request.
- The *COMIC* badge text was unreadable in the light theme.

### How to test
```bash
cd backend && npm run dev:s3      # storage emulator (terminal 1)
cd backend && npm run dev         # API (terminal 2); reset codes are printed here without SMTP
cd mobile && npx expo start       # Metro (terminal 3), then scan the QR code with Expo Go
cd backend && npm test            # 64 tests, includes accounts / progress / favorites / reset
```
In the app: Profile → *Create account*, read a comic to page 3, then Profile → *Sign out* (History empties) → *Sign in* → History, and open the comic: it resumes on page 3. Try Settings → *Light*, the heart on a series page, and Library search and filters. To reset a password: Sign in → *Forgot password?* → *Send code*, copy the code from terminal 2.

Act as a second device with curl (Git Bash):
```bash
TOKEN=$(curl -s localhost:5000/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"YOUR_EMAIL","password":"YOUR_PASSWORD"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.accessToken')
curl -s localhost:5000/api/history -H "Authorization: Bearer $TOKEN"          # what the account has
curl -s -X PUT localhost:5000/api/progress/EPISODE_ID -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"lastPage":1}'                    # "read" to page 2 elsewhere
```
Then pull to refresh on the phone's History tab (or reopen the app). The episode shows page 2, and opening it starts there.

Real email: set the `SMTP_*` values in `backend/.env` (Brevo or a Gmail app password; see backend/README.md → *Password-reset email*).

## Addendum Step 4: mobile video player, Comics/Videos tabs (2026-12-05)

### Navigation
- Bottom tabs: **Home** (new) and **Library**. Favorites, History and Profile arrive with reader accounts in Phase 2.
- New **Video** screen in the root stack, next to SeriesDetails and Reader.
- New dependencies, all supported by Expo Go (no dev build): `expo-video`, `react-native-webview`, `react-native-youtube-iframe`.

### Home
- Featured banners, then **Continue**: the latest unfinished episode per series, comic or video, with a progress bar and "Page 3 of 4" or "2:34 left".
- **Latest comics** and **Latest videos** are separate rows (from `GET /home`); video cards show a duration badge and your progress. Then Popular and genre rows.
- Skeletons while loading, pull to refresh, an empty state and an error state with retry.

### Series details
- A **Comics | Videos** switch, shown only when the series has both. Otherwise the page opens on whichever type exists.
- The main button is *Start reading · Ep 1* / *Start watching · Ep 1*, or *Continue reading/watching · Ep N* when you have unfinished progress.
- Video rows show a ▶ thumbnail and duration; every row shows a progress bar and *Read* / *Watched* when finished.

### Video player
- **R2 / S3 videos** play in `expo-video` with native controls (seek, ±skip, fullscreen). Rotate the phone for a full-screen landscape player; the fullscreen button forces landscape for landscape videos.
- **YouTube overflow videos** use the official iframe embed only (no scraping or downloading).
- **Resume:** reopening starts where you stopped, unless you finished it (≥95%). Progress is saved every ~10 s, on pause, when the app goes to the background and when leaving the screen. Reopening a stored video seeks to the saved second before playback starts.
- **Up next:** at the end, a 5-second countdown to the next video (videos only; comics and videos are numbered separately) with *Play now* / *Cancel*. Prev/Next buttons sit under the player.
- Keeps the screen awake. A spinner while buffering. If playback fails, *Try again* fetches a fresh signed URL and resumes at the same second.

### Reader
- Records the current page. Opening an unfinished comic resumes at that page; *Continue* passes the page explicitly.

### Progress storage
- Progress is **stored on the device** (persisted Zustand, newest 300 episodes) until Phase 2 adds reader accounts and syncs it through the existing `Progress` model. The History tab comes with Phase 2.

### Known limitation
- **YouTube episodes may need one tap on Play.** YouTube blocks autoplay with sound inside Android WebViews, even with the library's autoplay options. YouTube may also show its own ads on embeds. Stored (R2) videos autoplay normally.

### Verified (Android emulator, Expo Go, local S3 emulator)
1. **Home:** Featured, Continue, Latest comics, Latest videos (0:15 / 0:30 badges), Popular and genre rows all render. The tab bar works.
2. **R2 playback:** Ep 2 plays with native controls; at the end, *Up next in 5* appears and auto-advances to Ep 3.
3. **YouTube:** the Ep 3 embed loads and plays after a tap.
4. **Resume:** played the Pilot to 15 s, left, reopened → resumed at 15 s (checked against the timecode burned into the test video), then played to the end and showed Up next.
5. **Series details:** the Comics/Videos switch, *Continue watching · Ep 3*, *Continue reading · Ep 2* after reading 3 of 4 pages, progress bars and *Watched*.
6. **Landscape:** the player fills the screen.
7. Typecheck, lint and `expo-doctor` (20/20) are clean.

Three bugs were found and fixed during the emulator run:
- The resume point was overwritten by the `0:00` the player reports while loading.
- Leaving a YouTube episode before it played marked it watched, because the stored duration was used instead of the real one.
- YouTube position polling stacked unanswered requests while paused.

### How to test
```bash
cd backend && npm run dev:s3      # storage emulator (terminal 1)
cd backend && npm run dev         # API (terminal 2)
cd mobile && npx expo start       # Metro (terminal 3), then scan the QR code with Expo Go
```
Android emulator instead of a phone:
```bash
adb reverse tcp:8081 tcp:8081 && adb reverse tcp:5000 tcp:5000 && adb reverse tcp:4569 tcp:4569
adb shell am start -a android.intent.action.VIEW -d exp://localhost:8081 -p host.exp.exponent
```
On a real phone, video URLs point at `S3_PUBLIC_ENDPOINT`. Set it in `backend/.env` to your PC's LAN IP (e.g. `http://192.168.1.5:4569`) and allow TCP 4569 through the firewall, like port 5000.

Then:
1. Home → **Latest videos** → *Ingest Demo Ep 1 · Pilot*. Watch ~15 s, go back, open it again: it resumes there.
2. Let it finish: *Up next* counts down to Ep 2.
3. Ep 3 is the YouTube episode: tap Play.
4. Home → **Continue** shows what you were watching or reading.
5. Library → **Ingest Demo** → switch **Comics | Videos**. Read part of a comic and come back: the bar and *Continue reading* appear.
6. Rotate the phone on the video screen for full-screen landscape.

## Addendum Step 3: admin panel for video and storage (2026-12-05)

### Decision
- "Has comics / Has videos" are **read-only indicators** (your choice), set automatically by the server from published, ready episodes.

### Admin panel
- **Dashboard** (new home page): a storage card showing used vs `R2_BUDGET_GB`, with 80% and 95% markers. The bar and badge turn amber at ≥80% and red at ≥95%, with a banner advising YouTube hosting. There's a breakdown (comics, stored videos, YouTube videos, covers), a series count, and CLI workflow tips.
- **Series detail:**
  - The ✓/✗ Comics and Videos badges are read-only, with a tooltip explaining they're automatic.
  - The episode list has All / Comics / Videos filters and type, content (pages, or duration with 720p/YouTube), size, processing and publish columns.
  - The new-episode form has a Comic/Video choice that follows the filter; numbering is per type.
- **Video episodes:**
  - A preview: an HTML5 player for stored videos, or the official YouTube embed (`youtube-nocookie.com`).
  - **Upload MP4** goes straight to storage with presigned multipart (3 parts at a time). It shows progress and can be cancelled (the storage upload session is aborted). Metadata comes from the browser, and the thumbnail from the frame at 10%. MP4 only; above 300 MB it suggests the CLI. Uploads over the budget are refused.
  - **YouTube:** accepts an ID or any common URL form, shows the parsed ID, and rejects other links. Replacing a stored video with a YouTube link frees its storage (with a warning first).
- **Comic episodes:** the PDF upload is labelled for small files. Where the server has PDF conversion off (production), the dropzone is replaced by the exact `fap-ingest comic …` command.
- Publish/Unpublish moved to the episode header (works for both types). Each episode shows its storage size, and its duration and resolution for videos.

### Backend
- `GET /admin/config`: `{ directUploads, serverPdfProcessing, budgetGb, uploadPartSizeMb }`.
- `GET /admin/episodes/:id` now includes `playback` (for the preview player).

### Verified
- **Headless Edge E2E** against the live stack (local S3 emulator):
  1. The dashboard storage card loads.
  2. The series badges render as plain badges, and the Videos filter shows only videos.
  3. A new video episode → **93 MB MP4 uploaded from the browser in 10 parts** → the preview plays (12 s, 1280×720), the thumbnail was captured, publish works.
  4. YouTube: an invalid URL is rejected (Save disabled); a `watch?v=…&t=5s` URL is parsed to the ID and saved, and the embed shows.
  5. The dashboard went 43.5 MB → 132 MB.
  6. The comic page shows the PDF dropzone and 3 page tiles in development.
  7. The test episodes were deleted.
- **Mocked states:** 85% → amber bar and warning banner; 97% → red bar and critical banner. With production config (PDF conversion off), the comic page shows the CLI command instead of the dropzone.
- Backend **50/50** tests. Admin typecheck, lint and production build are clean.

### How to test
```bash
cd backend && npm run dev:s3      # storage (CORS for the admin origin is preconfigured)
cd backend && npm run dev         # API
cd admin && npm run dev           # http://localhost:5173  (admin@fap.local / admin12345)
```
Then: Dashboard → storage card. Series → **Ingest Demo** → Comics/Videos badges and filters. Videos tab → **+ Add video** → Upload MP4 (any H.264 MP4) or YouTube (paste a URL).

## Addendum Step 2: local ingest CLI, `tools/ingest` (2026-12-05)

### New package: `fap-ingest`
- **Commands:** `comic`, `video`, `folder` (bulk), `usage`, `verify`. Global flags: `--dry-run`, `--force`, `--publish`. Video flags: `--source r2|youtube`, `--youtube-id <id|url>`, `--target-mb <n>`, `--allow-over-budget`. A summary table is printed at the end, and the exit code is non-zero if any episode failed.
- **Comic flow:** pdftoppm → sharp WebP q80 + 300 px thumbnail + 16:9 episode thumbnail, identical to the server pipeline. Then presigned PUTs straight to storage and `complete`.
- **Video flow:**
  1. ffprobe.
  2. ffmpeg with the addendum profile (≤720p and never upscaled, x264 CRF 28 slow, AAC 96k, `+faststart`), or two-pass with `--target-mb`.
  3. The before/after size is printed.
  4. Thumbnail from the frame at 10%.
  5. **Resumable S3 multipart upload** with a progress bar, then `complete`.

  YouTube episodes store only the id, plus a thumbnail when a file is given.
- **Idempotent and resumable:** ready episodes are skipped. `.ingest-state.json` (atomic writes) records uploaded files and finished parts with their ETags. Conversions and encodes are cached in `WORK_DIR`. An expired upload session restarts automatically.
- **Budget:**
  - Folder mode projects the remaining R2 videos' total using the measured compression ratio and **recommends** which episodes to host on YouTube; it never decides itself.
  - An upload that would exceed `R2_BUDGET_GB` is refused (override with `--allow-over-budget`). The check runs before the episode is created, so a refused run leaves nothing half-made.
- **Concurrency:** 4 pages and 2 uploads at a time (configurable). Video settings (`VIDEO_MAX_HEIGHT`, `VIDEO_CRF`, `VIDEO_PRESET`, `AUDIO_BITRATE`) live in `tools/ingest/.env`, because ffmpeg runs here.
- `npm run make-sample` generates a sample series: 2 PDFs and 2 1080p test-pattern videos of 310 MB and 154 MB.

### Backend additions for the CLI
- `GET /admin/series/:idOrSlug` (lookup by slug); `POST /admin/series` accepts an explicit `slug` (the folder name).
- `PATCH /admin/episodes/:id` accepts `publishAt`: a future date sets `scheduled`, `null` clears it. Automatic publishing comes with the Phase 3 scheduler.
- `GET /admin/storage/verify?seriesId=`: checks that every file the database references for a series exists in storage.
- Tests no longer pick up dev-only storage settings from `backend/.env` (they were leaking `S3_PUBLIC_ENDPOINT`).

### Tools installed
- ffmpeg 9.1 (`winget install Gyan.FFmpeg`); `pdfinfo` comes with Poppler.

### Verified (acceptance criteria 2–4, plus extras)
- **#2:** `fap-ingest --publish folder --dir sample-content --target-mb 22` created the series and cover, ingested 2 comics (3 and 4 pages) and 2 videos (310 MB → 21.4 MB and 154 MB → 21.5 MB at 1280×720), and published them, with no manual DB edits.
- **#3:** the same run with `INGEST_SIMULATE_CRASH_AFTER_PARTS=1` stopped after 1 of 3 parts. The re-run skipped both comics, **reused the encode, uploaded only parts 2–3** ("resuming upload: 1/3 parts already uploaded") and finished video 2. A third run skipped everything.
- **#4:** `fap-ingest usage` and `GET /admin/storage/usage` give the same number (45,581,325 bytes, 0.5%). `verify` reports every file present.
- **#6:** the API process ran no ffmpeg or pdftoppm (all encoding happened in the CLI).
- A stored video read through its signed URL with ffprobe is H.264 720p + AAC, 30 s, with `moov` at the start of the file (faststart).
- A YouTube episode (URL form accepted) stores 0 bytes of video and plays back as `{ source: 'youtube', youtubeId }`.
- An API with a 20 MB budget refused an over-budget upload (exit 1, YouTube advice) and created no episode.
- **Tests:** CLI 8/8 (scanner, budget plan, ffmpeg args, state store); backend **48/48**. Typecheck and lint are clean.

### How to test
```bash
# storage + API (two terminals)
cd backend && npm run dev:s3
cd backend && npm run dev

cd tools/ingest
npm install
cp .env.example .env            # INGEST_API_KEY = value from backend/.env; tool paths if not on PATH
npm run make-sample             # sample-content/ingest-demo (2 PDFs + 2 videos)
npm run ingest -- --dry-run folder --dir sample-content
npm run ingest -- --publish folder --dir sample-content --target-mb 22
npm run ingest -- folder --dir sample-content          # everything skipped
npm run ingest -- usage
npm run ingest -- verify --series ingest-demo
npm test
# resume test: delete the series in admin (or use a new slug), then
INGEST_SIMULATE_CRASH_AFTER_PARTS=1 npm run ingest -- folder --dir sample-content --target-mb 22
npm run ingest -- folder --dir sample-content --target-mb 22   # resumes from part 2
```
The "Ingest Demo" series (2 comics, 2 R2 videos, 1 YouTube episode) is in your dev database; it appears in the app's Library for comics now, and its videos will show once Step 4 adds video playback.

## Addendum Step 1: schema, direct uploads, R2, usage (2026-12-05)

### Decisions (recorded in `ADDENDUM_VIDEO_AND_INGEST.md` §10)
- Videos: ~5–10 min at 720p. YouTube Unlisted overflow allowed. PC: Windows 11.
- Development storage is a **local S3 emulator** (`npm run dev:s3`, s3rver) running the same code path as R2. Your `backend/.env` now uses it (`STORAGE_DRIVER=s3`); a real R2 bucket is a `.env` change later.

### Backend
- **Episode:** `contentType` (`comic` | `video`, default `comic`), `video { source: r2|youtube, key?, youtubeId?, durationSec, sizeBytes, width, height }`, `storageBytes`. The unique index moved to `(seriesId, contentType, number)`, so comics and videos are numbered independently.
- **Series:** `hasComics`, `hasVideos` (maintained from published episodes), `storageBytes` (cover + banner). New **Progress** model with video fields; its endpoints arrive with Phase 2 (reader accounts).
- **Startup migrations** (`jobs/migrations.ts`, idempotent): tag legacy episodes as comics, swap the old unique index, and backfill byte counts and series flags.
- **Direct uploads** (`/admin/uploads/presign|complete|abort`): the server picks every storage key. There are presigned PUTs for pages, thumbnails and small files, and multipart uploads (10 MB parts) for video with a **resume** mode that re-signs only the remaining parts. `complete` checks each object exists in storage before saving metadata, deletes leftover pages, and accepts a YouTube id or URL.
- **Video playback:** `GET /episodes/:id` returns `playback: { source:'r2', streamUrl }` (4 h signed URL, supports range requests) or `{ source:'youtube', youtubeId }`. Storage keys are never exposed.
- **`GET /series/:id/episodes?type=`** (defaults to comic, so the current app is unaffected). **`GET /home`** has separate `latestComics` and `latestVideos` rows.
- **Storage usage** (`GET /admin/storage/usage`): real stored bytes, from HEAD/stat of each object, against `R2_BUDGET_GB` (default 9), with warnings at 80% and 95%.
- **Ingest key:** admin routes also accept `X-Ingest-Key: $INGEST_API_KEY` (constant-time compare, admin scope only).
- **Golden rule 1:** server-side PDF conversion (`SERVER_PDF_PROCESSING=auto`) is refused in production; comics go through the CLI. It still works in development.
- S3 driver: `size()`, presigned PUT, multipart create/sign/complete/abort, and a separate client-facing endpoint for presigned URLs (`S3_PUBLIC_ENDPOINT`).
- Scripts: `npm run dev:s3` (emulator with CORS) and `npm run storage:cors` (applies CORS to R2). The README documents R2 bucket, token, CORS and range setup.

### Deviation
- `VIDEO_MAX_HEIGHT` and `VIDEO_CRF` (addendum §5.3) belong to ffmpeg, which runs in the ingest CLI. They'll live in `tools/ingest/.env` (Step 2) rather than the API's env.

### Verified
- Backend: **45/45 tests** (new `uploads.test.ts`, 19 tests against an in-process S3 server): comic presign → upload → complete → serve, missing-page rejection, video multipart with a simulated crash + resume → complete → **range request 206**, YouTube URL parsing, independent comic/video numbering, usage sums and thresholds, ingest-key scoping, home rows, production PDF gate, and the migration on a legacy document plus the old index.
- Live stack on the emulator: seed → API → ingest-key multipart upload (11 MB) → complete → publish → range read → usage → home → delete (usage and `hasVideos` drop back).
- Android emulator: Library covers and reader pages load from the S3 emulator.

### How to test
```bash
# terminal 1: storage
cd backend && npm run dev:s3
# terminal 2: API (runs migrations on start)
cd backend && npm run dev
# once: sample data into the emulator
cd backend && npm run seed
# automated
cd backend && npm test
# manual: usage endpoint with the ingest key (Git Bash)
KEY=$(grep ^INGEST_API_KEY= backend/.env | cut -d= -f2)
curl -s localhost:5000/api/admin/storage/usage -H "X-Ingest-Key: $KEY"
curl -s localhost:5000/api/home
```
On a phone, set `S3_PUBLIC_ENDPOINT=http://<PC LAN IP>:4569` and allow ports 5000 and 4569 through Windows Firewall. On the Android emulator, run `adb reverse tcp:4569 tcp:4569` (plus 5000 and 8081).

## Addendum Step 0: Phase 1 audit (2026-12-05)

Audit of the repo against the Phase 1 checklist in `ADDENDUM_VIDEO_AND_INGEST.md` §1. Every item was re-checked by running it, not just by reading code.

| # | Checklist item | Result | How it was verified |
|---|---|---|---|
| 1 | Monorepo structure matches PROJECT.md §3 | ✅ | Folder layout checked; the addendum is now saved at the repo root |
| 2 | Docker Compose / local run; `.env.example` complete | ✅ local run · ⚠️ Compose not executed | Every key read by `env.ts` is in `.env.example`. The local stack runs. `docker-compose.yml` parses, and the production build the Dockerfile uses (`npm run build` → `node dist/server.js`) starts and serves `/health`. Docker isn't installed on this PC (by your Phase 1 choice), so `docker compose up` itself wasn't run. |
| 3 | Models User / Series / Episode with fields and indexes | ✅ | Schema review; the unique `(seriesId, number)` index is covered by tests |
| 4 | Storage supports `local` and `s3` | ✅ after fixes 1–3 | New `s3Driver.test.ts` runs against an S3-compatible server (s3rver): upload/download, presigned GET, **HTTP range requests**, tamper rejection, prefix delete. Then the full stack (seed → PDF pipeline → API → images) ran on `STORAGE_DRIVER=s3` |
| 5 | PDF → WebP pipeline, `uploaded → processing → ready/failed` | ✅ | Jest pipeline tests; seed run; admin E2E |
| 6 | Admin: login, series CRUD, episode CRUD, PDF upload, status, retry | ✅ | Headless-Edge E2E: create → upload a corrupt PDF → **Failed** with message, Publish disabled → **Retry** (backend logged `reprocess 202`) → valid PDF → **Ready** → cleanup |
| 7 | Mobile: Library, Series details, Reader (vertical + paged, pinch/double-tap zoom, slider, overlay) | ✅ after fix 4 | Android emulator. **Real two-finger pinches** injected through the emulator's gRPC API, in both directions and in both modes; double-tap; pan while zoomed; slider seek (2/4 → 4/4); overlay |
| 8 | Preloads next pages; skeleton + retry on a failed page | ✅ | Backend request log: opening an episode fetches the next 3 pages, near the end the next episode's first 3 pages are fetched, and reopening after an app restart is served from cache. A page file was hidden to force a failure: "Page 4 didn't load" + Retry appeared, and after restoring the file Retry loaded it |

### Fixes made during the audit
1. **S3/R2 uploads:** the AWS SDK now adds CRC checksums (aws-chunked streaming) by default, which Cloudflare R2 and other S3-compatible stores don't fully support. Checksums are now only sent when an operation requires them.
2. **S3/R2 public images:** with no `CDN_BASE_URL`, cover, banner and thumbnail URLs pointed at the bucket's S3 endpoint, which is private on R2, so the images would not load. Making the bucket public would also have exposed pages and original PDFs. The bucket now stays private, and these images get long-lived presigned URLs (7 days) unless a CDN domain is configured.
3. **Cacheable signed URLs:** signed URLs (local and S3) are now aligned to half-TTL time windows. Repeated requests within a window return the identical URL, so clients and CDNs can cache it, and every URL stays valid for at least TTL/2. `publicUrl` and the serializers became async to support this.
4. **Pinch zoom was blocked by list scrolling (Android):** a pinch whose fingers spread along the scroll axis (sideways in page mode, up/down in webtoon mode) was captured by the list's native ScrollView and never zoomed. Phase 1 testing used single-finger input only, so this was missed. The new `usePinchGuard` turns list scrolling off on the UI thread the moment a second finger lands, and turns it back on when the pinch ends, leaving it off if the page stayed zoomed.
5. Expo patch update 58.1.0 → 58.1.1 (`expo-doctor` now passes 20/20 checks).

### Tests
- Backend: **26/26** pass (new: S3 driver suite, signed-URL stability). Set `S3_TEST_ENDPOINT/BUCKET/ACCESS_KEY/SECRET_KEY` to run the S3 suite against a real R2 bucket.
- Typecheck and lint are clean in backend, admin and mobile; the admin production build passes.

### Notes
- On this Wi-Fi network the emulator can't reach the PC's LAN IP (Windows Firewall, Public profile). Emulator testing used `adb reverse tcp:8081 tcp:8081` and `adb reverse tcp:5000 tcp:5000`, with the app opened at `exp://localhost:8081`. A real phone on Wi-Fi needs the firewall rule in `mobile/README.md`.

## Phase 1 — Foundation + Reader (2026-11-29)

### Decisions (recorded in PROJECT.md)
- **Local infra:** MongoDB and Poppler installed natively via winget (no Docker on the dev machine). `docker-compose.yml` (mongo, redis, optional backend) is included for later.
- **Job queue:** in-process with deduplication and crash recovery, behind a small interface so BullMQ + Redis can replace it later.
- **Comic style: mixed.** Each series stores a default `readingMode` (vertical/horizontal) and `readingDirection` (ltr/rtl). The app falls back to vertical/LTR.
- **Storage keys, not URLs, in the DB.** Pages get short-lived signed URLs per request, and covers/thumbnails live under `public/`. Fields renamed accordingly (`coverKey`, `bannerKey`, `thumbnailKey`, `pages[].key/thumbKey`). The API still returns `coverUrl`, `bannerUrl`, `thumbnailUrl`, `pages[].url/thumbUrl`.
- **State management:** Zustand (both apps).
- API additions: `GET /api/config`, `POST /admin/series/:id/cover|banner`, `POST /admin/episodes/:id/thumbnail|unpublish`, `GET /admin/episodes?seriesId=`.

### Backend
- Express 5 + TypeScript (strict), Zod-validated env, central error handler, Helmet, CORS allowlist, rate limits (stricter on auth).
- Models: User, Series, Episode (indexes incl. unique `(seriesId, number)`, `accessType` default `free`).
- Auth for admins: login, refresh with rotation (replaying a used refresh token revokes all sessions), logout, `GET /me`.
- Storage service: local disk (HMAC-signed, expiring `/media` URLs; `private/` never served) and S3-compatible (presigned URLs, optional CDN).
- PDF pipeline: pdftoppm → sharp WebP + thumbnails with limited concurrency, statuses `uploaded → processing → ready/failed`, retry/reprocess, leftover-page cleanup, auto episode thumbnail, cache-busting `pagesVersion`.
- Public catalog endpoints (series list with search/genre/status/sort/pagination, details by id or slug, episodes list, episode with signed pages + prev/next). Admin CRUD for series and episodes.
- `npm run seed`: admin user, 2 sample series (one webtoon-style vertical, one manga-style RTL) and 3 episodes, with generated PDFs run through the real pipeline.
- Tests: 19 Jest + Supertest tests covering auth, episode access and the PDF pipeline.

### Admin panel
- Login. Series list/search/pagination, create/edit/delete, cover and banner upload.
- Episode management: create, edit, PDF drag-and-drop upload with progress, live processing status, retry/reprocess, publish/unpublish, custom thumbnail, page preview grid.

### Mobile app
- Library grid (responsive columns, infinite scroll, pull-to-refresh, sort, skeletons, error/empty states).
- Series details: banner, cover, genres, description, episode list with newest/oldest toggle, "Start reading".
- Reader: vertical and horizontal modes, LTR/RTL, pinch, double-tap and pan zoom, tap zones, overlay with page counter and scrub slider, brightness, mode/direction toggles remembered per series, prev/next episode, keep-awake, optional screenshot blocking, per-page skeleton and retry, end-of-episode card, cache by stable key, next-episode preloading.

### Verification
- Backend: 19/19 Jest tests pass; typecheck and lint are clean in all three packages; `expo-doctor` passes 20/20 checks.
- Admin panel E2E (headless Edge): login → create series → cover → add episode → PDF upload → **Ready** → **Published**.
- Android emulator (Pixel 6, Expo Go, SDK 58): the series created in admin appeared in the Library. Tested series details; vertical scroll with page counter; horizontal paging with LTR and RTL; double-tap zoom, pan while zoomed (page stays put), reset and swipe; overlay; mode toggle; end card → next episode.

### Device-testing fixes (Gesture Handler 3 on Android)
- A pan gesture whose `enabled` is a Reanimated SharedValue still blocked the list's native scrolling, even while false. It now uses a React boolean.
- Tap gestures had no movement limit, so a fast drag ending on a screen edge also fired tap-to-turn. Taps now set `maxDistance`.
- Zoom/pan bounds follow the fitted image in page mode (no panning into the letterbox bars).
- Jest + MongoDB driver 7: the driver's dynamic `import('os')` fails inside Jest's VM sandbox. The test DB helper passes `runtimeAdapters: { os }`.

### Not in Phase 1 (by plan)
- Reader progress auto-save / "Continue" → Phase 2 (needs reader accounts). "Rate this episode" on the end card → Phase 3.
- Page reorder/delete/replace, scheduled publishing → later phases (endpoints listed in PROJECT.md §7).
- Bottom tabs (Home, Favorites, History, Profile) → Phase 2. Phase 1 uses a Library → Series → Reader stack.
- OpenAPI/Postman collection → still to do (endpoints are documented in backend/README.md).
