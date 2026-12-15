# FAP — Episode-wise Comics Reader App

> **Instructions for Claude Code:** Read this whole file first. Build the project phase by phase (see Section 12). After each phase, make sure the app runs, write a short note in `CHANGELOG.md`, and only then move on. Ask me before making any decision that is not covered here. Keep code clean, typed (TypeScript) and commented where logic is non-obvious.

---

## 1. Overview

**FAP** is a mobile app where users read comic books episode by episode. All comic content is **owned by me (the admin)** and uploaded as PDFs through an admin panel. The backend converts every PDF into page-wise WebP images, so the mobile reader is fast, zoomable and cacheable.

- App name: `FAP` (keep the display name in ONE config constant so it can be changed easily: `APP_NAME`).
- Platforms: Android first, iOS-compatible.
- Users: readers (mobile app) and one or more admins (web panel).

## 2. Tech Stack

| Layer | Choice |
|---|---|
| Mobile app | React Native (Expo, TypeScript), React Navigation, Zustand, React Query |
| Backend | Node.js + Express (TypeScript) |
| Database | MongoDB (Mongoose) |
| Auth | JWT (access + refresh) with email/password; Google Sign-In optional later |
| File storage | Any S3-compatible store, env-configurable: **Backblaze B2** in production (no card), Cloudflare R2 or AWS S3 by changing env. Local disk or the S3 emulator for development |
| PDF → images | `pdftoppm` (poppler-utils) + `sharp` for WebP conversion, run in a background job queue (simple in-process queue for MVP, swappable for BullMQ + Redis later) |
| Push notifications | Firebase Cloud Messaging (FCM) |
| Admin panel | React (Vite + TypeScript) web app |
| Validation | Zod |
| Deployment | Docker Compose for local; backend on Render/Railway/VPS |

> **Decision (Phase 1):** Local dev runs MongoDB and Poppler natively (installed via winget) instead of Docker. `docker-compose.yml` is still provided. Redis is not used yet: the job queue is in-process behind a small interface (`backend/src/jobs/pdfQueue.ts`).

## 3. Repository Structure (monorepo)

```
fap/
├── PROJECT.md
├── CHANGELOG.md
├── docker-compose.yml
├── render.yaml            # Render Blueprint (free hosting, see docs/DEPLOYMENT.md)
├── docs/DEPLOYMENT.md
├── backend/
│   ├── src/
│   │   ├── config/          # env, db, storage, fcm
│   │   ├── models/          # Mongoose schemas
│   │   ├── routes/
│   │   ├── controllers/
│   │   ├── services/        # pdfProcessor, storage, notifications
│   │   ├── middleware/      # auth, admin, errorHandler, rateLimit, upload
│   │   ├── jobs/            # PDF processing queue, scheduled publishing
│   │   ├── utils/
│   │   └── server.ts
│   ├── .env.example
│   └── package.json
├── admin/                   # React admin web panel
│   └── src/ (pages, components, api, store)
└── mobile/                  # React Native (Expo) app
    └── src/
        ├── api/
        ├── screens/
        ├── components/
        ├── navigation/
        ├── store/
        ├── hooks/
        ├── theme/
        └── utils/
```

## 4. Features

### 4.1 Mobile app — MVP

- **Splash + Onboarding** (2–3 screens, skippable)
- **Auth**: register, login, logout, forgot password, guest browsing (reading allowed, progress sync needs login)
- **Home**: featured banner carousel, "Continue Reading", "New Episodes", "Popular", genre rows
- **Library**: all series in a grid with cover art, pagination / infinite scroll
- **Search**: by title, genre filter, status filter (ongoing / completed), sort (latest, popular, A–Z)
- **Series details**: cover, description, genres, status, rating, episode list (newest/oldest toggle), "Start reading" / "Continue" button, favorite button
- **Episode reader** (core feature, see 4.2)
- **Favorites**: saved series
- **Reading history**: recently read episodes with progress
- **Profile**: avatar, name, stats (episodes read, streak), settings
- **Settings**: dark/light/system theme, default reading mode, reading direction, data saver, clear cache, notification toggles
- **Static pages**: About, Terms, Privacy Policy, Contact/Feedback

### 4.2 Reader (most important)

- Page images loaded from CDN URLs, **lazy loaded + cached** (use `expo-image` or `react-native-fast-image`)
- **Two modes**, switchable: vertical scroll (webtoon style) and horizontal page-by-page swipe
- Default mode and direction come from the **series** (admin sets them, content is mixed); a user setting can override later
- Pinch zoom + double-tap zoom, pan when zoomed
- Reading direction: LTR / RTL
- Tap center toggles overlay (top bar: title, back; bottom bar: page slider, prev/next episode)
- Page counter ("5 / 28") and scrub slider
- Keep screen awake while reading
- Brightness control in overlay
- Auto-save progress (last page) every few seconds and on exit (debounced)
- End-of-episode card: "Next episode", "Rate this episode", "Back to series"
- Preload next 2–3 pages and the first pages of the next episode
- Handle slow network gracefully: per-page skeleton + retry button

### 4.3 Engagement features (Phase 3–4)

- Push notifications: new episode released, new series added (FCM, topic-based per series for favorites)
- **Offline download** of episodes (store page images locally, manage storage, delete downloads)
- Episode **likes** and **ratings (1–5)**
- **Comments** per episode with reply, report and delete-own; admin moderation
- Daily **reading streak** and badges
- **Recommendations** ("More like this" by genre)
- Share series/episode via deep link (`fap://series/:id`, `https://<domain>/s/:id`)

### 4.4 Admin panel (web)

- Admin login (role-based)
- **Dashboard**: total users, total reads, top series, top episodes, new users per day (charts)
- **Series management**: create / edit / delete, upload cover and banner, genres, status, description, featured toggle, default reading mode/direction
- **Episode management**: upload PDF, episode number, title, thumbnail, release date, publish / draft / scheduled
- **PDF processing status** per episode: `uploaded → processing → ready → failed` with retry button
- **Page reorder / delete / replace** for fixing a bad page after conversion
- **Scheduled release**: future `publishAt`, auto-publishes via cron job and sends notification
- **Users**: list, search, ban/unban
- **Comments**: list reported comments, delete, ban user
- **Notifications**: send custom push broadcast
- **Static content** editor (Terms, Privacy, About)

### 4.5 Monetization (optional, keep schema ready but disabled behind a feature flag)

- Episode access types: `free | premium | coins`
- Subscription or coin purchase, rewarded ads unlock
- Implement ONLY if I ask later. Just add the `accessType` field now (default `free`).

## 5. PDF Processing Pipeline

1. Admin uploads a PDF (max size configurable, default 200 MB) to `POST /api/admin/episodes/:id/pdf`.
2. File is saved to temporary storage and an Episode status is set to `processing`.
3. Background job:
   - Run `pdftoppm -r 130 -png input.pdf page` (DPI configurable via env)
   - Convert each PNG to **WebP** (quality 80) using `sharp`; also create a small thumbnail (width 300) for page strip
   - Upload to storage at `episodes/{episodeId}/pages/{pageNumber}.webp` (thumbnails at `episodes/{episodeId}/thumbs/{pageNumber}.webp`)
   - Save `pages: [{ number, key, thumbKey, width, height }]` on the Episode
   - Set status `ready` (or `failed` with `errorMessage`)
4. Delete temp files.
5. Original PDF is stored privately (never exposed publicly) at `private/episodes/{episodeId}/source.pdf`.

Requirements:
- Process pages with limited concurrency to avoid memory spikes.
- Pages must be served via **signed URLs or a CDN with hotlink protection**, not as public guessable links (configurable).
- Implementation note: the DB stores storage **keys**; the API turns them into short-lived signed URLs per request. Cover/banner/thumbnail images live under `public/` and are not signed.

## 6. Database Models (MongoDB / Mongoose)

```ts
User {
  _id, name, email (unique), passwordHash, avatarUrl,
  role: 'user' | 'admin', isBanned: boolean,
  dateOfBirth?: Date,                    // age gate: asked at signup (13+); set once, only an admin changes it
  fcmTokens: string[] (hidden),
  streak: { current, longest, lastReadDate },   // Phase 4: days by the phone's local date
  badges: [{ key, earnedAt }],                   // Phase 4: computed on the server, kept once earned
  settings: { theme, readingMode, readingDirection,
              notifications: { newEpisodes, newSeries },   // Phase 3
              autoplayNext, dataSaver,
              showMature },                // age gate: default false; only adults (18+) can turn it on
  blockedUserIds: ObjectId[],            // Phase 3: their comments are hidden from this user
  notificationsReadAt?, lastActiveAt?,   // Phase 3: inbox read mark, active-reader stats
  refreshTokens: [{ jti, expiresAt }],   // for refresh-token rotation
  passwordReset?: { codeHash, expiresAt, issuedAt, attempts },  // 6-digit email code, hidden
  createdAt, updatedAt
}

Series {
  _id, title, slug (unique), description, coverKey, bannerKey,   // API: coverUrl, bannerUrl
  genres: string[], status: 'ongoing' | 'completed' | 'hiatus',
  readingMode: 'vertical' | 'horizontal',   // default reader mode for this series
  readingDirection: 'ltr' | 'rtl',          // default direction for this series
  isFeatured: boolean, isPublished: boolean,
  isMature: boolean,                        // age gate: 18+, default false
  episodeCount, totalReads, ratingAvg, ratingCount,
  hasComics, hasVideos, storageBytes,       // addendum: maintained automatically
  announcedAt?,                             // Phase 3: "new series" notification sent once
  createdAt, updatedAt
}

Episode {
  _id, seriesId (ref), number, title, thumbnailKey, thumbnailAuto,   // API: thumbnailUrl
  pages: [{ number, key, thumbKey, width, height }], // API returns url/thumbUrl (signed)
  pagesVersion,            // bumped on every (re)processing; used as client cache-buster
  pdfKey (private storage key),
  processingStatus: 'uploaded' | 'processing' | 'ready' | 'failed',
  errorMessage?,
  publishStatus: 'draft' | 'scheduled' | 'published',
  publishAt?: Date, publishedAt?: Date,
  accessType: 'free' | 'premium' | 'coins', // default 'free'
  contentType: 'comic' | 'video',            // addendum: default 'comic'
  video?: { source: 'r2' | 'youtube', key?, youtubeId?, durationSec, sizeBytes, width, height },
  storageBytes,                              // bytes this episode uses in storage
  pagesBytes?,                               // Phase 3: page images only = comic download size
  reads, likes, ratingAvg, ratingCount, commentCount,
  createdAt, updatedAt
}
// unique index: (seriesId, contentType, number)   (addendum; was (seriesId, number))

Progress {
  _id, userId, seriesId, episodeId, contentType: 'comic' | 'video',
  lastPage, totalPages,                     // comics
  lastPositionSec?, durationSec?,           // addendum: video resume
  completed: boolean, updatedAt             // newest write wins when devices sync
}
// unique index: (userId, episodeId)

Favorite { _id, userId, seriesId, createdAt }  // unique (userId, seriesId)

Rating { _id, userId, episodeId, seriesId, value (1-5) } // unique (userId, episodeId)

Like { _id, userId, episodeId }                // unique (userId, episodeId)

Comment {
  _id, userId?, episodeId, seriesId, parentId?,  // one level of replies
  text (≤1000, cleaned + profanity-masked),
  isHidden, hiddenReason?: 'reports' | 'admin', reportCount, replyCount, createdAt,
  deletedAt?                                     // Phase 4: "Comment deleted" placeholder (author deleted
}                                                //   their account; others had replied). No userId, empty text.

Report { _id, reporterId, commentId, reason: 'spam'|'abuse'|'spoiler'|'other', note?,
         status: 'open'|'resolved'|'dismissed', createdAt }   // unique (reporterId, commentId)

Download (client-side only: files under the app's documents folder + a persisted list)

Notification {                                  // Phase 3: inbox + push history
  _id, type: 'new_episode'|'new_series'|'broadcast', audience: 'all'|'favorites',
  title, body, seriesId?, episodeId?, contentType?, sentCount, failedCount, createdBy?, createdAt
}

DailyStat { date 'YYYY-MM-DD' (UTC, unique), reads, newUsers, activeUsers, comments, likes }

StaticPage {                                    // Phase 4: missing = built-in default text
  _id, key: 'about'|'terms'|'privacy'|'contact' (unique), title, body (≤50k, simple formatting),
  contactEmail? (contact page: "Send feedback" address), updatedBy?, createdAt, updatedAt
}
```

## 7. API Design (REST, prefix `/api`)

### Auth
- `POST /auth/register` `{name,email,password,dateOfBirth: 'YYYY-MM-DD'}` → `{user, accessToken, refreshToken}` (under 13 → 400); `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`
- `POST /auth/forgot-password` `{email}` → always the same reply; emails a 6-digit code (15 min, 5 tries, 1 per minute)
- `POST /auth/reset-password` `{email, code, password}` → signs out every device and returns a new session
- `GET /me`, `PATCH /me` `{name?, dateOfBirth?, settings?: {theme, readingMode, readingDirection, autoplayNext, dataSaver, showMature}}`. The user object includes `dateOfBirth` (or null), `isAdult`, `canSeeMature`. `dateOfBirth` can only be set while empty (a different value → 409). `showMature: true` needs a date of birth (else 400) and age 18+ (else 403); admins are exempt.
- `DELETE /me` `{password}` (Phase 4) → deletes the account and everything linked to it right away (likes, ratings, comments, reports, progress, favorites, blocks; counters fixed). Top-level comments that others replied to become "Comment deleted" placeholders. Wrong password → 403; admins can't delete themselves here.
- `GET /me/badges?localDate=YYYY-MM-DD` (Phase 4) → `{streak, stats, badges: [{key, title, description, target, current, earned, earnedAt}]}`
- `POST /me/fcm-token` `{token}`, `DELETE /me/fcm-token` `{token}` (Phase 3: register/unregister this device for push)
- `GET /me/blocked`, `POST /users/:id/block`, `DELETE /users/:id/block` (Phase 3)

### Public / user
- **Age gate:** series with `isMature` (and their episodes) are only visible to signed-in readers aged 18+ with `settings.showMature` on, and to admins / the ingest key. For everyone else they are left out of `/home`, `/series` (search), `/genres`, recommendations, favorites, continue/history and the inbox; `GET /series/:id`, `/episodes/:id`, comments, likes and ratings on them return 403 with `details.code: 'MATURE_CONTENT'`. Push about mature series goes only to readers who may see them. Share pages show "Mature content (18+)" without title or cover. Series, home cards, progress items and inbox items carry `isMature`/`seriesIsMature` so the app can blur covers.
- `GET /config` (app name, reader screenshot-block flag, monetization flag)
- `GET /home` (featured, new episodes, popular, genre rows)
- `GET /series?search=&genre=&status=&type=comic|video&ids=a,b&sort=latest|popular|az&page=&limit=`
- `GET /genres` → `[{genre, count}]` (published series the caller may see)
- `GET /series/:id` (details + `isFavorite` for the signed-in reader)
- `GET /series/:id/episodes?order=asc|desc`
- `GET /episodes/:id` (returns pages with signed URLs; check access/publish status; also `prevEpisodeId`/`nextEpisodeId`, and `progress` — the signed-in reader's saved position, else null)
- `POST /episodes/:id/read` `{localDate: 'YYYY-MM-DD'}` (Phase 4, signed in) → `{streak}`; the phone's local date counts a streak day (accepted within −2…+1 days of the server's date). Reads are counted once per reader on their first progress save.
- `PUT /progress/:episodeId` comics `{lastPage, totalPages?, completed?}`, videos `{lastPositionSec, durationSec?, completed?}`; `completed` defaults to last page / ≥95%
- `POST /progress/sync` `{items: [{episodeId, ...fields, updatedAt}], since?}` → `{items, applied, serverTime}`; newest `updatedAt` wins per episode (max 500 items)
- `GET /progress/continue` (unfinished, one per series)
- `GET /history?type=comic|video&page=&limit=`
- `POST/DELETE /favorites/:seriesId`, `GET /favorites`, `POST /favorites/sync` `{seriesIds}` → union, newest first
- Phase 3 engagement (signed-in, not banned):
  - `POST/DELETE /episodes/:id/like` → `{liked, likes}`; `PUT /episodes/:id/rating` `{value 1–5}`, `DELETE /episodes/:id/rating` → `{myRating, ratingAvg, ratingCount}`
  - `GET /episodes/:id` adds `engagement: {likes, liked, ratingAvg, ratingCount, myRating, commentCount}` and `downloadBytes` on episode summaries
  - `GET /episodes/:id/comments?parentId=&page=&limit=` (guests allowed; top level newest first, replies oldest first; hides blocked users' comments and replies)
  - `POST /episodes/:id/comments` `{text, parentId?}`, `DELETE /comments/:id` (own, or admin), `POST /comments/:id/report` `{reason, note?}`
- Phase 3 notifications: `GET /notifications` (guests see announcements for everyone; signed-in readers also get favorites' new episodes, filtered by their settings) → `{items, unread}`; `POST /notifications/read`
- `POST /internal/cron` (header `X-Cron-Secret`) publishes due scheduled episodes, for a free external pinger
- Share pages (outside `/api`): `GET /s/series/:id`, `/s/read/:id`, `/s/watch/:id` → small HTML page with Open Graph tags that opens `fap://...` or shows the store link
- `GET /series/:id/recommendations?limit=1..20` (Phase 4, default 10) → published series sharing genres, ranked by shared genres then reads, topped up with popular series
- `GET /pages/:key` (Phase 4) `about|terms|privacy|contact` → `{key, title, body, contactEmail, updatedAt}` (built-in text until edited)
- Public web pages (outside `/api`): `GET /p/:key` → the same page as HTML (Play Store privacy-policy URL); `GET /p/delete-account` → how to delete an account with or without the app (Play Store account-deletion URL)

### Media (local storage driver only, outside `/api`)
- `GET /media/public/*` — public images (covers, banners, thumbnails)
- `GET /media/episodes/*?exp=&sig=` — page images, HMAC-signed and expiring

### Addendum: video + direct uploads (see `ADDENDUM_VIDEO_AND_INGEST.md`, details in backend/README.md)
- `GET /series/:id/episodes?type=comic|video` (defaults to `comic`)
- `GET /episodes/:id` → for videos adds `playback: { source:'r2', streamUrl } | { source:'youtube', youtubeId }`
- `GET /home` → featured, latestComics, latestVideos, popular, genres
- `POST /admin/uploads/presign` (single PUTs, multipart start, multipart resume), `POST /admin/uploads/complete`, `POST /admin/uploads/abort`
  - `complete` accepts each file's size (`pages[].bytes`, `pages[].thumbBytes`, `thumbnailBytes`, video `sizeBytes`). With them the API makes no storage reads; without them it checks every file with a HeadObject.
- `POST /admin/series/:id/image/presign` `{ role: cover|banner }` → `{ key, url }` (the uploader resizes to WebP itself), `POST /admin/series/:id/image/complete` `{ role, key, bytes }`
- Every response carries `X-Storage-Calls: A=…;B=…;C=…`: the storage calls that request made, by Backblaze B2 transaction class (the ingest CLI's daily budget).
- `GET /admin/storage/usage`
- All admin routes also accept `X-Ingest-Key` (ingest CLI, admin scope only)

### Admin (role = admin)
- `GET /admin/stats?days=7..365` (default 30) → totals, daily series, top series, top-rated and most-read episodes, open reports
- CRUD `/admin/series` (`isMature` in create/patch), `POST /admin/series/:id/cover`, `POST /admin/series/:id/banner` (multipart `image`)
- CRUD `/admin/episodes` (`GET /admin/episodes?seriesId=`), `POST /admin/episodes/:id/thumbnail` (multipart `image`)
- `POST /admin/episodes/:id/pdf` (multipart `pdf`), `POST /admin/episodes/:id/reprocess`
- `PATCH /admin/episodes/:id/pages` (reorder / delete / replace)
- `POST /admin/episodes/:id/publish`, `POST /admin/episodes/:id/unpublish`; schedule with `PATCH /admin/episodes/:id` `{publishAt}` (future date → `scheduled`, `null` cancels). An in-process timer (every minute) plus `/internal/cron` publish due episodes and notify.
- `GET /admin/users?search=&banned=`, `PATCH /admin/users/:id/ban` `{banned}` (a ban also signs the user out and drops their push tokens), `DELETE /admin/users/:id` (Phase 4: deletes a reader account and all its data, same as `DELETE /me`; refused for admins and for the ingest key)
- `PATCH /admin/users/:id/date-of-birth` `{dateOfBirth: 'YYYY-MM-DD' | null}` (age gate: correct or clear a reader's date of birth; `GET /admin/users` adds `dateOfBirth`, `age`, `showMature`)
- `GET /admin/reports?status=open|resolved|dismissed` (grouped per comment), `POST /admin/reports/:commentId/resolve` `{action: dismiss|hide|delete, banAuthor?}`
- `GET /admin/comments?search=&hidden=&episodeId=&userId=`, `PATCH /admin/comments/:id` `{isHidden}`, `DELETE /admin/comments/:id`
- `GET /admin/notifications` (sent history), `POST /admin/notifications` `{title, body?, seriesId?, episodeId?}` (broadcast), `GET /admin/notifications/status` (is push configured)
- `GET /admin/pages`, `PUT /admin/pages/:key` `{title, body, contactEmail?}`, `POST /admin/pages/:key/reset` (Phase 4)

Standard response shape:
```json
{ "success": true, "data": {}, "message": "", "pagination": { "page": 1, "limit": 20, "total": 100 } }
```

## 8. Mobile App Navigation

```
Root
├── Onboarding (first launch only)
├── Auth stack: Login, Register, ForgotPassword
└── Main tabs
    ├── Home
    ├── Library (Search + filters)
    ├── Favorites
    ├── History
    └── Profile → Settings, Downloads, Notifications, Blocked users, Streak & badges,
                  About, Contact & feedback, Terms, Privacy, Delete account
Modal/stack screens: SeriesDetails (Comics | Videos tabs, "More like this"), Reader, Video, Comments,
Notifications (bell on Home), Badges, Page, DeleteAccount
Overlays: Onboarding (first launch, guests only), "Badge earned" toast
Deep links: fap://series/:id, fap://read/:id, fap://watch/:id, fap://notifications, fap://home
```

Implemented so far (Addendum Step 5 / Phase 2): Home, Library (search + filters), Favorites, History and
Profile tabs; Login, Register and ForgotPassword modals; Settings; SeriesDetails, Reader and Video stack
screens. Guests keep progress and favorites on the device; signing in merges them into the account and
keeps every device in sync. Phase 3 added Comments, Notifications (inbox + bell), Downloads and Blocked
users screens, the like / rating / share bar on the reader's end card and the video screen, download
buttons on episode rows, and deep links. Phase 4 added onboarding, the streak card and Badges screen with
a "Badge earned" toast, About/Contact/Terms/Privacy pages, Delete account, "More like this" on series
pages, a branded splash screen and a crash screen with "Restart the app".

Design guidelines:
- Dark theme as default, clean and image-focused, consistent spacing/typography via a `theme/` folder
- Skeleton loaders instead of spinners, pull-to-refresh, friendly empty/error states
- Fully responsive for different screen sizes

## 9. Security & Compliance

- Hash passwords with bcrypt; JWT access token (short life) + refresh token (rotation)
- Helmet, CORS allowlist, rate limiting (stricter on auth and comments), input validation with Zod
- Admin routes protected by role middleware
- Sanitize comment text; profanity filter (basic)
- Signed URLs / CDN hotlink protection for page images
- Android `FLAG_SECURE` screenshot blocking inside Reader (setting flag in backend config, default off)
- **Play Store requirements** for user comments: report + block features, Terms, Privacy Policy, account deletion option (`DELETE /me`)
- Age gate: date of birth at signup (13+); mature (18+) series are filtered on the server, off by default, and blurred in the app until tapped
- Never commit secrets; use `.env`

## 10. Environment Variables (`backend/.env.example`)

```
PORT=5000
NODE_ENV=development
MONGO_URI=
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
ACCESS_TOKEN_TTL=15m
REFRESH_TOKEN_TTL=30d

STORAGE_DRIVER=local            # local | s3
S3_ENDPOINT=                    # B2: https://s3.<region>.backblazeb2.com  R2: https://<account>.r2.cloudflarestorage.com
S3_REGION=                      # B2: <region> (e.g. us-west-004)  R2: auto
S3_BUCKET=
S3_ACCESS_KEY=                  # B2: application keyID
S3_SECRET_KEY=                  # B2: applicationKey
S3_FORCE_PATH_STYLE=true
STORAGE_BUDGET_GB=9             # 10 GB free on B2 and R2
CDN_BASE_URL=
SIGNED_URL_TTL_SECONDS=3600

PDF_DPI=130
PDF_MAX_SIZE_MB=200
REDIS_URL=

FCM_SERVICE_ACCOUNT_JSON=        # Phase 3: service-account JSON or a path to it; empty = no push
CRON_SECRET=                    # Phase 3: X-Cron-Secret for POST /api/internal/cron (min 16 chars)
COMMENT_AUTO_HIDE_REPORTS=3
ANDROID_PACKAGE=com.fap.reader  # share pages
APP_STORE_URL=
SMTP_HOST=                      # password-reset email; empty in dev = printed to the log
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
MAIL_FROM=
RESET_CODE_TTL_MINUTES=15
APP_NAME=FAP
SENTRY_DSN=                     # Phase 4: backend crash reporting (Sentry free plan); empty = off
```

Mobile (`mobile/.env`): `EXPO_PUBLIC_API_URL`, and `EXPO_PUBLIC_SENTRY_DSN` (Phase 4; empty = crash reporting off).

(See `backend/.env.example` for the full, current list, including local-storage and PDF tuning variables.)

## 11. Quality Requirements

- TypeScript strict mode everywhere
- ESLint + Prettier configured
- Meaningful error handling and central error middleware
- Seed script (`npm run seed`) creating: 1 admin user, 2 sample series, 3 sample episodes (use small placeholder PDFs)
- Basic tests for auth, episode access and the PDF pipeline (Jest + Supertest)
- `README.md` in each package with setup and run steps
- Postman/Thunder collection or an OpenAPI (Swagger) doc for the API

## 12. Build Phases

### Phase 1 — Foundation + Reader
- [x] Monorepo setup, Docker Compose (Mongo, Redis), env config
- [x] Models: Series, Episode, User
- [x] Storage service (local + S3)
- [x] PDF processing pipeline + job queue
- [x] Admin panel: login, series CRUD, episode CRUD + PDF upload with status
- [x] Mobile: Library, Series details, Reader (both modes, zoom)
- **Done when:** I can upload a PDF in admin, see it processed, and read it smoothly on my phone.

### Phase 2 — Users & Progress (done in Addendum Step 5)
- [x] Auth (register/login/refresh), guest mode, password reset by emailed code
- [x] Progress save + "Continue reading", history (comics and videos)
- [x] Favorites, search, filters, sort
- [x] Dark/light theme, settings
- **Done when:** a user can sign up, read, close the app, and resume from the same page on another device.

### Phase 3 — Engagement (done; see CHANGELOG)
- [x] FCM push notifications + scheduled publishing cron (push sends once Firebase keys are added; in-app inbox works now)
- [x] Offline downloads (comics + R2 videos; YouTube stays online-only)
- [x] Likes, ratings, comments + reporting + blocking + admin moderation
- [x] Deep links and sharing (share pages on the backend; verified Android App Links come with a real domain)
- [x] Admin dashboard with analytics

### Phase 4 — Polish & Growth
- [x] Streaks and badges
- [x] Recommendations
- [x] Onboarding, static pages, account deletion
- [x] Performance pass (image caching, list virtualization), crash reporting (Sentry; on when DSNs are added)
- [x] Release build setup (EAS) and Play Store assets checklist (the first real build waits for hosting and the owner's Expo/Play accounts)
- [x] Age gate for mature (18+) series
- [x] Deployment guide for free hosting (`docs/DEPLOYMENT.md`, `render.yaml`)
- [ ] (Optional) monetization behind a feature flag

## 13. Working Rules for Claude Code

1. Work one phase at a time; do not start the next until the current one runs end to end.
2. Before each phase, briefly list the files you plan to create or change.
3. Prefer simple, readable solutions; avoid over-engineering.
4. Keep the API contract in Section 7 consistent. If you must change it, update this file.
5. After each phase, update `CHANGELOG.md` and tell me how to run and test it.
6. If something is unclear or there are two good options, ask me instead of guessing.

## 14. Open Questions (answer before or during Phase 1)

- Comic style: manga, webtoon, or western? → **Mixed.** Each series stores its own default `readingMode` and `readingDirection`; app fallback is vertical / LTR.
- Will the app have any 18+ content? (affects age rating, Play Store policy and the app name choice) → **Possibly** (owner, 2026-12-05): plan for a mature content rating and an age gate in the app. **Age gate** (owner, 2026-12-06): date of birth at signup, **13+ to sign up**; `isMature` flag on Series; enforced on the server (mature series and episodes hidden from guests and under-18s everywhere); a "Show mature content" setting, **off by default**; mature covers blurred until the reader taps and confirms, **remembered per series** on the phone. Accounts without a date of birth are **asked once** when they turn the setting on; readers can't change it afterwards, an admin can.
- Hosting preference: free tier (Render + Cloudflare R2 + MongoDB Atlas) or own VPS? → **Free tier** (owner, 2026-12-06): Render (API as a Docker web service, admin as a static site), MongoDB Atlas M0, cron-job.org as the wake-up pinger. **Storage → Backblaze B2** (owner, 2026-12-13: Cloudflare R2 needs a card): comic pages and covers in a private B2 bucket through its S3-compatible API; **videos on YouTube (Unlisted)** by default, because B2's free downloads are only 3× what you store per month. R2 still works by changing env. No domain yet: links use `fap://` and the `onrender.com` share pages. The APK can be shared directly as an alternative to the Play Store. Guide: `docs/DEPLOYMENT.md`.
- Do I want login mandatory or guest reading allowed? → default: guest allowed
- Password reset → **6-digit code by email over any free SMTP** (Brevo or a Gmail app password). Without SMTP in development, the email is printed to the backend log.
- Local dev infra → **native MongoDB + Poppler via winget, in-process queue** (no Docker/Redis needed for dev).
- Push notifications (Phase 3) → **built now, Firebase later.** Server, inbox and app code are done; real delivery starts when `FCM_SERVICE_ACCOUNT_JSON` (backend) and `google-services.json` (mobile dev build) are added. Push is Android-only for now and goes to signed-in readers; guests use the inbox.
- Offline downloads (Phase 3) → **comics and R2 videos**; YouTube episodes are never downloadable. Each episode row shows its size; Settings shows the total.
- Comments (Phase 3) → one level of replies; 3 open reports hide a comment until reviewed (`COMMENT_AUTO_HIDE_REPORTS`); a ban signs the user out everywhere.
- Analytics "reads" → **signed-in readers only** (owner, 2026-12-05): their first open of each episode counts; guest reads aren't counted for now.
- Streaks and badges (Phase 4) → a day counts when a signed-in reader opens any episode, by the **phone's local date**. **Standard badge set:** first episode; 3/7/30-day streak; 10/50/100 episodes; finished a series; first comment; first rating. Computed on the server; shown on Profile with a "badge earned" toast.
- Account deletion (Phase 4) → **delete everything immediately**, after re-entering the password: account, progress, favorites, likes, ratings, push tokens and all their comments. Replies by others under a deleted comment stay, under a "Comment deleted" placeholder.
- Contact/Feedback (Phase 4) → **email link**: Contact text and the feedback address are edited in admin; "Send feedback" opens the phone's email app with the app version and device model filled in.
- Crash reporting (Phase 4) → **Sentry on mobile + backend**, built now and switched on by adding `SENTRY_DSN` (backend) / `EXPO_PUBLIC_SENTRY_DSN` (mobile); free Developer plan.
- Monetization → not built (only on request); `accessType` stays `free`.
- Release build (Phase 4) → **EAS Build free tier** (`mobile/eas.json`: `preview` = installable APK, `production` = Play Store AAB). Release builds refuse to start without an https `EXPO_PUBLIC_API_URL`. The Google Play developer account (one-time $25) is the owner's.
- App icon (Phase 4) → **generated** by `mobile/scripts/generate-icons.cjs` (open book on the accent color); replace the PNGs any time with a designed icon.
- Play Store (Phase 4) → **checklist** in `mobile/store/PLAY_STORE_CHECKLIST.md`; listing assets in `mobile/store/`.
