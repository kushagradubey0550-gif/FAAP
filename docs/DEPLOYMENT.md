# Deploying FAP on free tiers

How to put FAP online for **$0 a month**: the API on **Render**, the database on **MongoDB Atlas**, comic pages and covers on **Backblaze B2** (no card needed), videos on **YouTube** (Unlisted), and the Android app as an **APK you share yourself** (the Play Store stays optional, see `mobile/store/PLAY_STORE_CHECKLIST.md`). There's no custom domain yet: links use the free `*.onrender.com` addresses and the app's own `fap://` scheme.

Commands are for Git Bash on your PC, run from the repo root unless a `cd` says otherwise.

## 0. What runs where

| Piece                          | Where                                                     | Free tier                                                                                    | Notes                                                                                                                                                               |
| ------------------------------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API (`backend/`)               | Render web service (Docker)                               | 750 instance-hours/month, 512 MB RAM                                                         | **Sleeps after 15 minutes without traffic**, then the first request takes about a minute. Its disk is wiped on every deploy and restart, so nothing is stored on it |
| Admin panel (`admin/`)         | Render static site                                        | Free, 100 GB bandwidth/month                                                                 | Plain files, never sleeps                                                                                                                                           |
| Database                       | MongoDB Atlas M0                                          | 512 MB storage                                                                               | Plenty for users, progress and comments. Pages and videos are not stored here                                                                                       |
| Comic pages, covers            | Backblaze B2 (S3-compatible API)                          | 10 GB storage; uploads and API calls free; downloads free up to 3× what you store, per month | Private bucket: the API and the apps only get short-lived signed links. `STORAGE_BUDGET_GB=9` warns you before 10 GB. No card needed                                |
| Videos                         | YouTube (Unlisted)                                        | Free                                                                                         | Only the video id is stored. Video in B2 would use up its free downloads fast (see step 3)                                                                          |
| PDF → pages, video compression | **Your PC** (`tools/ingest`)                              | –                                                                                            | pdftoppm and ffmpeg never run on Render (`SERVER_PDF_PROCESSING=false`)                                                                                             |
| Scheduled publishing           | cron-job.org                                              | Free                                                                                         | Wakes the API every few minutes so scheduled episodes go out on time                                                                                                |
| Android app                    | EAS Build (Expo)                                          | Free monthly build quota, low-priority queue                                                 | Builds the APK in the cloud                                                                                                                                         |
| Optional                       | Firebase (push), Brevo (email, 300/day), Sentry (crashes) | Free                                                                                         | Each one is off until you set its variable                                                                                                                          |

You'll end up with three addresses. The examples below use these names; yours may differ if a name is taken:

- API: `https://fap-api.onrender.com` (the app and the ingest CLI use `https://fap-api.onrender.com/api`)
- Admin: `https://fap-admin.onrender.com`
- B2 endpoint: `https://s3.<region>.backblazeb2.com` (e.g. `https://s3.us-west-004.backblazeb2.com`)

## 1. Push the code to GitHub

Render deploys from the GitHub repo (`kushagradubey0550-gif/FAAP`, private is fine). Make sure the latest commit is pushed, and that **no secrets are in it**: `.env` files, `google-services.json` and the Firebase admin key are git-ignored. Check:

```bash
git status --short          # nothing secret should be listed as added
git ls-files | grep -iE '\.env$|google-services|service-account|firebase-adminsdk' || echo "no secrets tracked"
```

## 2. MongoDB Atlas (database)

1. Sign up at https://www.mongodb.com/cloud/atlas/register → **Create** a cluster → **M0 (Free)**. Pick the cloud region **closest to your Render region** (for example AWS Mumbai or Singapore with Render's Singapore region).
2. **Database Access → Add new database user**: username `fap`, **Autogenerate secure password**, copy it. Role: **Read and write to any database**.
3. **Network Access → Add IP address → Allow access from anywhere (`0.0.0.0/0`)**. Render's free plan has no fixed outgoing IP, so this is needed; the user/password protects the database.
4. **Connect → Drivers** → copy the `mongodb+srv://…` string. Put your password in, and add the database name `fap` before the `?`:
   ```
   mongodb+srv://fap:<PASSWORD>@cluster0.xxxxx.mongodb.net/fap?retryWrites=true&w=majority&appName=Cluster0
   ```
   If the password has symbols such as `@ : / ? #`, URL-encode them (or generate one without symbols).

That's your `MONGO_URI`. Indexes are created on the API's first start.

## 3. Backblaze B2 (file storage)

B2 gives **10 GB free without a payment method** and speaks the S3 API, so the API uses it exactly like any S3 store (signed GET links for pages, presigned PUT and multipart uploads; never browser POST uploads).

**What's free, and what that means for FAAP** (backblaze.com/cloud-storage/pricing and /transaction-pricing):

- Storage: the first 10 GB. `STORAGE_BUDGET_GB=9` and `fap-ingest usage` warn at 80% and 95%.
- API calls (uploads, download requests, listings; Classes A, B and C): free.
- **Downloads (egress): free up to 3× the data you store, per month** (averaged over the month); B2 charges for more. With 3 GB stored that's about 9 GB of downloads a month.
- Comic pages are small (~4 MB per episode) and the app keeps pages it has shown in its image cache, so a reader downloads an episode once: about 2,000+ first-time episode reads a month per 3 GB stored.
- A 9-minute video is ~20 MB per full view, so the same allowance is only ~450 views a month. **That's why videos go to YouTube** (step 7). `fap-ingest usage` prints these numbers for your real data.
- B2 → **Caps & Alerts**: look at it once. Set caps (and email alerts) for downloads and transactions so a busy day can't run up a bill; when a cap is reached, those requests fail until the counters reset at 00:00 GMT.

Steps:

1. Sign up at https://www.backblaze.com/sign-up/cloud-storage (free, no card). Pick the **region** closest to your readers when asked; it can't be changed later.
2. **B2 Cloud Storage → Buckets → Create a Bucket**:
   - Name: globally unique, e.g. `fap-media-<something>` (letters, digits, dashes).
   - Files in Bucket: **Private**. Everything is served through signed links.
   - Default encryption: either; Object Lock: off.
   - The bucket card shows its **Endpoint**, e.g. `s3.us-west-004.backblazeb2.com`. Then:
     - `S3_ENDPOINT=https://s3.us-west-004.backblazeb2.com`
     - `S3_REGION=us-west-004` (the part between `s3.` and `.backblazeb2.com`)
     - `S3_BUCKET=fap-media-<something>`
3. **Application Keys → Add a New Application Key** (not the master key: it doesn't work with the S3 API):
   - Name: `fap-api`
   - Allow access to Bucket(s): **only your bucket**
   - Type of Access: **Read and Write**
   - Leave "Allow List All Bucket Names", file name prefix and duration empty.
   - Copy **keyID** → `S3_ACCESS_KEY` and **applicationKey** → `S3_SECRET_KEY`. The applicationKey is shown only once.
4. **CORS** is only needed if you upload **videos to the bucket from the admin panel** (browser PUTs straight to B2, which read each part's `ETag`). Videos on YouTube, the ingest CLI, the phone app and images in the admin panel need no CORS. To set it, from your PC:
   - Make a temporary key that may change bucket settings: **Add a New Application Key**, access to **All** buckets, **Read and Write**.
   - Run (Git Bash, from `backend/`):
     ```bash
     STORAGE_DRIVER=s3 S3_ENDPOINT=https://s3.us-west-004.backblazeb2.com S3_REGION=us-west-004 \
     S3_BUCKET=<your bucket> S3_ACCESS_KEY=<fap-api keyID> S3_SECRET_KEY=<fap-api applicationKey> \
     STORAGE_ADMIN_KEY_ID=<temporary keyID> STORAGE_ADMIN_SECRET=<temporary applicationKey> \
     CORS_ORIGINS=https://fap-admin.onrender.com npm run storage:cors
     ```
     It applies this rule through the S3 API and prints it back:
     ```json
     [
       {
         "AllowedOrigins": ["https://fap-admin.onrender.com"],
         "AllowedMethods": ["GET", "PUT", "HEAD"],
         "AllowedHeaders": ["*"],
         "ExposeHeaders": ["ETag"],
         "MaxAgeSeconds": 3600
       }
     ]
     ```
   - Delete the temporary key afterwards.
   - Leave the bucket's **CORS Rules** in the B2 web UI at "Do not share": those are B2-native rules, kept separately from the S3 rules above.

Optional check from your PC against the real bucket. It uploads, presigns PUT and multipart, does a range request and a multipart abort, and deletes its test files:

```bash
cd backend
S3_TEST_ENDPOINT=https://s3.us-west-004.backblazeb2.com S3_TEST_REGION=us-west-004 S3_TEST_BUCKET=<your bucket> \
S3_TEST_ACCESS_KEY=<keyID> S3_TEST_SECRET_KEY=<applicationKey> npx jest tests/s3Driver.test.ts
```

### Alternative: Cloudflare R2

R2 needs a card on file. If you get one later, nothing in the code changes: create a bucket and an **Object Read & Write** API token, then set `S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, `S3_REGION=auto`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` (and the same CORS rule in the bucket's settings). R2 egress is free, so videos could live there too.

## 4. Render (API and admin panel)

The repo has a **Blueprint** (`render.yaml`) that creates both services with the right settings.

1. https://dashboard.render.com → sign up with GitHub → give Render access to the `FAAP` repo.
2. **New → Blueprint** → pick the repo → it reads `render.yaml` and lists `fap-api` (Docker, free) and `fap-admin` (static site).
3. Change the `region:` line in `render.yaml` first if Singapore isn't closest to your readers (free regions: Oregon, Ohio, Virginia, Frankfurt, Singapore).
4. Fill in the values it asks for. You don't know the final `onrender.com` addresses yet, so use the names shown (`fap-api`, `fap-admin`) and correct them after the first deploy if Render picked different ones:

   | Variable                          | Value                                                                                                                                                       |
   | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `MONGO_URI`                       | the Atlas string from step 2                                                                                                                                |
   | `PUBLIC_BASE_URL`                 | `https://fap-api.onrender.com` (no `/api`)                                                                                                                  |
   | `CORS_ORIGINS`                    | `https://fap-admin.onrender.com`                                                                                                                            |
   | `S3_ENDPOINT`                     | `https://s3.<region>.backblazeb2.com` from step 3                                                                                                           |
   | `S3_REGION`                       | the region from step 3, e.g. `us-west-004`                                                                                                                  |
   | `S3_BUCKET`                       | your bucket name from step 3                                                                                                                                |
   | `S3_ACCESS_KEY` / `S3_SECRET_KEY` | the `fap-api` application key's keyID / applicationKey from step 3                                                                                          |
   | `APP_STORE_URL`                   | where people without the app go from a share link: your APK download page (step 10) or later the Play listing. Leave empty for now if you don't have it yet |
   | `VITE_API_URL` (admin)            | `https://fap-api.onrender.com/api`                                                                                                                          |

   `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MEDIA_SIGNING_SECRET`, `CRON_SECRET` and `INGEST_API_KEY` are generated by Render. Don't change the JWT secrets later: that signs everyone out.

5. **Apply**. The first API build takes a few minutes (Docker image). When it's live:
   ```bash
   curl https://fap-api.onrender.com/health          # {"success":true,"data":{"status":"ok","app":"FAP"}}
   ```
   Open `https://fap-admin.onrender.com`; the login page should load.

If you change an address later, update `PUBLIC_BASE_URL`, `CORS_ORIGINS`, `VITE_API_URL` (admin sites need a **redeploy** after that, Vite builds it into the files) and the bucket's CORS rule (step 3).

### Create the admin account

The production database starts empty. Create the admin from your PC (nothing heavy, it only writes one user). `backend/.env`'s `MONGO_URI` must be the **same Atlas string as Render's**, including the `/fap` database name. Run it in a normal terminal (VS Code's terminal or PowerShell; plain Git Bash/mintty has no TTY):

```bash
cd backend
npm run seed -- --admin-only
```

It prints `Target database: <host>/<db>` (no credentials), then asks for the admin email and the password (hidden, typed twice). Press Ctrl+C if the target isn't your production cluster and database. Nothing lands in shell history, and the password is never printed. `--admin-only` skips the sample series, refuses a short password or the dev default, and ignores the `admin@fap.local` / `admin12345` defaults copied from `.env.example`. Sign in at the admin panel with that email and password. Run it again any time to reset the admin password.

Then in the admin panel: **Pages** → fill in Contact (the feedback email), and read the Privacy Policy and Terms and adjust them to you.

## 5. Scheduled publishing and keeping the API awake

The API publishes scheduled episodes every minute while it runs, but on the free plan it sleeps after 15 minutes. A free pinger wakes it:

1. Render → `fap-api` → **Environment** → copy the value of `CRON_SECRET`.
2. https://cron-job.org (free account) → **Create cronjob**:
   - URL `https://fap-api.onrender.com/api/internal/cron`
   - Schedule: every **10 minutes**
   - **Advanced**: request method **POST**, header `X-Cron-Secret` = the secret
3. **Test run** should show `200`. Check from your PC:
   ```bash
   curl -X POST -H "X-Cron-Secret: <secret>" https://fap-api.onrender.com/api/internal/cron
   ```

A ping every 10 minutes keeps the API from sleeping most of the time, so readers rarely hit the one-minute cold start. One always-on service uses about 730 of the 750 free hours a month; don't run a second always-on free service on the same Render account. If you'd rather save hours, ping every 30–60 minutes: scheduled episodes then go out up to that late, and the first reader after a quiet spell waits about a minute.

## 6. Uploading content (ingest CLI on your PC)

Comics are converted on your PC and uploaded straight to B2; Render only stores the metadata. Videos are uploaded to YouTube by you (step 7); the CLI records their ids.

1. Render → `fap-api` → Environment → copy `INGEST_API_KEY`.
2. Make the production settings file (git-ignored) and fill in `INGEST_API_KEY` (and `API_URL` if your address isn't `fap-api.onrender.com`):
   ```bash
   cd tools/ingest
   cp .env.production.example .env.production
   ```
   It sets `DEFAULT_VIDEO_SOURCE=youtube` and its own resume-state file, so local development (`.env`) stays separate.
3. Every command takes `--env production`, and every run prints `→ API https://… (.env.production)` first. The first command after a quiet spell may wait while the API wakes up.
   ```bash
   npx tsx src/index.ts --env production --dry-run folder --dir ../../content   # what would happen, nothing uploaded
   npx tsx src/index.ts --env production --publish folder --dir ../../content   # convert, upload, publish
   npx tsx src/index.ts --env production usage                                   # storage vs budget, B2 download allowance
   ```
   A video without a `youtubeId` in its `ep-NNN.json` stops with the steps to put it on YouTube. To store one video in B2 anyway, add `"source": "storage"` to its `ep-NNN.json` (or pass `--source storage` for the whole run). Mark adult series with `"mature": true` in their `series.json` (or tick **Mature (18+)** in the admin panel).

The admin panel's own "upload PDF" is off in production (`SERVER_PDF_PROCESSING=false`); it says to use the CLI. Covers, banners and thumbnails uploaded in the admin panel still work (small images, resized on the API and saved to B2). The admin panel's YouTube field works too; uploading a video file there goes to B2 and needs the CORS rule.

## 7. Videos on YouTube

1. https://studio.youtube.com (any Google account) → **Create → Upload videos** → pick the file (e.g. `content/<series>/videos/ep-001.mp4`).
2. **Details**: title and description as you like. Audience: "No, it's not made for kids" unless it is.
3. Under **Show more**, keep **Allow embedding** on. The app plays videos in YouTube's embedded player.
4. **Visibility → Unlisted → Save**. Unlisted videos play in the app and by link but don't appear in YouTube search. **Private** videos don't play in the app.
5. Copy the link YouTube shows, e.g. `https://youtu.be/AbCdEfGhIjK`. The **video id** is the 11 characters after `youtu.be/` (or after `watch?v=` in a `youtube.com` link): `AbCdEfGhIjK`.
6. Put it in the episode's JSON next to the video, `content/<series>/videos/ep-001.json`:
   ```json
   { "title": "The first episode", "youtubeId": "AbCdEfGhIjK" }
   ```
   The full link works too. Keep `ep-001.mp4` there if you like: the CLI then only uses it to make the episode thumbnail (nothing is uploaded to B2). Without the file, YouTube's own thumbnail is used.
7. Run the ingest (step 6). `usage` counts it under "videos (YouTube)", using 0 B of storage.

YouTube's rules apply to everything you upload there: sexually explicit content isn't allowed, and videos YouTube **age-restricts** can't be played in embedded players, so they won't play inside the app. Keep such videos out of YouTube (in B2 with `"source": "storage"`, within its download allowance, or not at all).

## 8. Optional services

All off until you set the variable in Render → `fap-api` → **Environment** (the service restarts by itself).

- **Push notifications (Firebase):** follow `backend/README.md` → "Push notifications" to get the service-account key. On Render use **Environment → Secret Files**: add a file named `firebase-admin.json` with the key's contents, then set `FCM_SERVICE_ACCOUNT_JSON=/etc/secrets/firebase-admin.json`. The app side (`google-services.json`) goes into EAS, see step 9.
- **Password-reset email (Brevo):** `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`. Without it, reset codes only appear in the Render log, so readers can't reset passwords; set this before real users arrive.
- **Crash reports (Sentry):** `SENTRY_DSN` for the API; `EXPO_PUBLIC_SENTRY_DSN` in EAS for the app.

## 9. Build the Android app against the deployed API

From `mobile/`, once (needs a free Expo account):

```bash
npm i -g eas-cli
eas login
eas init        # links the project to your Expo account
eas env:create --environment preview    --name EXPO_PUBLIC_API_URL --value https://fap-api.onrender.com/api --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_API_URL --value https://fap-api.onrender.com/api --visibility plaintext
# only if you set up Firebase push:
eas env:create --environment preview --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret
```

If `eas init` says it can't write to the dynamic config, add the `"extra": { "eas": { "projectId": "…" } }` it prints to `app.json` (inside `"expo"`); `app.config.ts` picks it up.

Build the APK:

```bash
eas build -p android --profile preview
```

It takes about 10–20 minutes on the free queue and ends with a download link and a QR code. The build stops early with a clear message if `EXPO_PUBLIC_API_URL` isn't an `https://…/api` address. The first build asks to create a signing key: say **yes** and let EAS keep it (back it up later with `eas credentials`). Every update must be signed with this same key, or phones refuse to install it over the old version.

## 10. Distributing the APK (instead of, or before, the Play Store)

An APK is a normal Android install file. Anyone can install it without the Play Store.

**Where to host it** (all free):

- **The EAS build page.** Each build's page on expo.dev has an install link and QR code that work for anyone with the link. Simplest for testers, but each new build has a new link.
- **GitHub Releases on a public repo.** Your code repo is private, and files in a private repo's releases need a GitHub login with access. Create a separate **public** repo (for example `fap-app`) with only a README, then for each version: **Releases → Draft a new release**, tag `v1.0.0`, attach the `.apk` downloaded from EAS. The link `https://github.com/<you>/fap-app/releases/latest` always points at the newest release; put it in `APP_STORE_URL` so share links send people there.
- A Google Drive or Dropbox link also works.

**What readers do** (tell them on the download page):

1. Open the link on the phone, download the `.apk`.
2. Open it. Android asks to allow **Install unknown apps** for the browser or file manager; allow it (Settings → Apps → Special app access → Install unknown apps).
3. **Play Protect** may warn that the app is from an unknown developer: tap **More details → Install anyway**. It may offer to scan the app; that's fine.
4. Sign in or create an account. The account keeps progress and favorites, so nothing is lost when reinstalling.

**Updates:** sideloaded apps don't update by themselves. Build a new APK (`eas build -p android --profile preview`; the version code goes up automatically), upload it as a new release, and tell readers to install it over the old one. They keep their data, as long as it's signed with the same EAS key. Change `"version"` in `app.json` (for example 1.0.0 → 1.1.0) when you want readers to see a new version number in Settings.

**Moving to the Play Store later:** Play re-signs apps with its own key (Play App Signing), so a Play install can't update an APK install, and the other way round. Readers switching uninstall the APK first; their account data stays on the server, but downloads made inside the app are deleted with it. Keep the package name `com.fap.reader`; it can't change after the first Play upload.

**Android developer verification:** Google is starting to require that apps installed on certified Android phones, including APKs from outside the Play Store, come from a verified developer. It is rolling out country by country (first countries in 2026, wider from 2027). Check https://developer.android.com/developer-verification for your country before you rely on APK-only distribution; if it applies, register there (APK builds from EAS keep working once you're verified).

## 11. Links into the app (custom scheme, no domain needed)

Without a domain, links work in two layers:

- **Inside the app**, notifications and the inbox open `fap://series/<id>`, `fap://read/<id>`, `fap://watch/<id>`, `fap://notifications` and `fap://home`.
- **Share links** are normal web addresses on the API: `https://fap-api.onrender.com/s/series/<id>`, `/s/read/<id>`, `/s/watch/<id>`. They show a preview (title, cover; just "Mature content (18+)" for mature series) in chat apps. Tapping one in Chrome on Android opens the app if it's installed (an `intent://` link with the `fap` scheme and package `com.fap.reader`); otherwise Chrome goes to `APP_STORE_URL` (your APK download page), or stays on the page if that's empty. The page also has an "Already installed? Tap here" `fap://` link for other browsers.

What doesn't work without a domain: **verified App Links** (`https://` links that open the app directly from any app without a page in between). They need a domain you control serving `/.well-known/assetlinks.json`, and `onrender.com` isn't yours. When you get a domain, point it at Render, change `PUBLIC_BASE_URL`, and add App Links then. The `fap://` links keep working alongside.

The first tap on a share link can take a minute if the API was asleep (see step 5).

Test on a phone or emulator with the APK installed:

```bash
adb shell am start -W -a android.intent.action.VIEW -d "fap://series/<seriesId>" com.fap.reader
adb shell am start -W -a android.intent.action.VIEW -d "https://fap-api.onrender.com/s/series/<seriesId>"
```

The first opens the series directly; the second opens the share page in the browser, which hands over to the app.

## 12. Check that everything works

Run through this once after the first deploy, then after big changes:

```bash
API=https://fap-api.onrender.com
curl -s $API/health
curl -s "$API/api/series?limit=3" | head -c 400; echo
curl -s -o /dev/null -w "%{http_code}\n" $API/p/privacy           # 200
curl -s -o /dev/null -w "%{http_code}\n" $API/p/delete-account    # 200
curl -s -X POST -H "X-Cron-Secret: <secret>" $API/api/internal/cron
```

- [ ] Admin panel: sign in, create a series with a cover (the cover shows → B2 works), mark one **Mature (18+)**. Set a YouTube id on a video episode and play it in the app.
- [ ] Ingest CLI: `npx tsx src/index.ts --env production usage` answers (and shows the B2 download allowance); ingest one comic episode with `--publish`.
- [ ] APK: install it, the home screen shows the series; open the comic; pages load.
- [ ] Age gate: as a guest the mature series is hidden; create an adult account, Settings → Show mature content → it appears blurred; tap → Show.
- [ ] Share a series from the app, open the link on another phone.
- [ ] Wait 30 minutes, open the app: it loads within about a minute even if the API slept.

## 13. Limits and troubleshooting

| Symptom                                                      | Cause / fix                                                                                                               |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| App or admin hangs for ~1 minute, then works                 | The API was asleep. Check the cron-job.org job is running                                                                 |
| Render deploy fails with `Invalid environment configuration` | The log lists the missing variable. All `S3_*` values are required with `STORAGE_DRIVER=s3`                               |
| `MongoServerSelectionError` in the Render log                | Atlas Network Access doesn't allow `0.0.0.0/0`, or the password in `MONGO_URI` needs URL-encoding                         |
| Admin: video uploads fail, browser console says CORS         | The bucket's S3 CORS rule (step 3) doesn't list the admin's exact address (https, no trailing slash)                      |
| Admin can't sign in, CORS error to the API                   | `CORS_ORIGINS` doesn't match the admin address                                                                            |
| Admin talks to `localhost`                                   | `VITE_API_URL` was missing at build time: set it and **redeploy** the static site                                         |
| Images in the app don't load                                 | `S3_ENDPOINT`/keys wrong; run `npx tsx src/index.ts --env production verify --series <slug>`                              |
| B2: `SignatureDoesNotMatch` / `AuthorizationHeaderMalformed` | `S3_REGION` doesn't match the endpoint (`s3.us-west-004…` → `us-west-004`), or the keyID/applicationKey are swapped       |
| B2: `AccessDenied` / `InvalidAccessKeyId`                    | The key isn't allowed on this bucket, it's the master key (not accepted by the S3 API), or it was deleted                 |
| B2: downloads start failing in the afternoon, fine next day  | A daily cap in B2 → Caps & Alerts was reached (counters reset 00:00 GMT). Move videos to YouTube or raise the cap         |
| YouTube video shows "Video unavailable" in the app           | It's Private (use Unlisted), embedding is off, or YouTube age-restricted it (age-restricted videos don't play embedded)   |
| "Storage at 80%" warnings                                    | Delete old episodes, or move videos still in B2 to YouTube (add `youtubeId` to their `ep-NNN.json`); B2 bills above 10 GB |
| Phone says "App not installed" when updating                 | The new APK is signed with a different key, or has a lower version code. Build with the same EAS project                  |
| Atlas sends "approaching 512 MB" mail                        | Unusual for this app (pages and videos aren't in the database). Check for runaway comments or old notifications in admin  |

Free-tier terms change. Check the current limits on each provider's pricing page before you rely on them.
