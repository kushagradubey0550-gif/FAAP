# FAP — Addendum: Phase 1 Audit, Video Section, Local Ingest & Free-Tier Storage

> **For Claude Code:** This file extends `PROJECT.md`. Where the two conflict, **this file wins**. Work in the order given in Section 9. Do not skip Step 0.

## 0. Context and hard constraint

- Phase 1 of `PROJECT.md` is reportedly complete (foundation, PDF pipeline, admin series/episode CRUD, Library, Series details, Reader).
- **Everything must run on free tiers. No paid service, no card-required paid feature.**
- All source content (comic PDFs and video files) lives on **the owner's PC**, not on any server.
- Scale: 150+ episodes of comics and 150+ video episodes (~200MB each raw, ~30GB total raw).
- Free object storage is only about **10GB** (Cloudflare R2 free tier, egress free). Raw videos will NOT fit. Videos must be compressed and/or partly hosted on YouTube (unlisted).

## 1. Step 0 — Phase 1 audit (do this first)

Before writing any new feature, audit the repo against Phase 1 of `PROJECT.md` and report in `CHANGELOG.md`:

- [ ] Monorepo structure matches Section 3 of `PROJECT.md`
- [ ] Docker Compose / local run works; `.env.example` complete
- [ ] Models: User, Series, Episode exist with the specified fields and indexes
- [ ] Storage service supports `local` and `s3` drivers
- [ ] PDF → WebP pipeline works end to end with status `uploaded → processing → ready/failed`
- [ ] Admin panel: login, series CRUD, episode CRUD, PDF upload, processing status, retry
- [ ] Mobile: Library, Series details, Reader (vertical + paged modes, pinch/double-tap zoom, page slider, overlay)
- [ ] Reader preloads next pages, shows skeleton + retry on failed page

For anything missing or broken: **fix it now**, then list what you fixed. Do not start Section 3 until this checklist is fully green. If an item is ambiguous, ask me.

## 2. Free-tier architecture (final)

| Concern | Service | Notes |
|---|---|---|
| Metadata | MongoDB Atlas free (M0, 512MB) | Never store files in DB |
| Comic page images | Cloudflare R2 free | WebP pages, ~1–2GB total expected |
| Compressed videos | Cloudflare R2 free | Must stay inside the 10GB budget together with comics |
| Overflow videos | YouTube **Unlisted** | Embedded via official iframe player |
| API | Free Node host (Render/Railway/etc.) | Sleeps when idle, small RAM/disk: **no heavy work here** |
| Heavy processing | **Owner's PC** (local ingest CLI) | PDF conversion and ffmpeg run here |

### Golden rules
1. The backend never receives large files and never runs `pdftoppm` or `ffmpeg` in production.
2. Large files go from the owner's PC **directly to R2** (CLI or presigned upload).
3. The backend only stores and serves **metadata** and issues **signed URLs**.

## 3. Local Ingest CLI (new package: `tools/ingest`)

A Node + TypeScript CLI that runs on the owner's PC.

### 3.1 Commands

```
fap-ingest comic  --series <slug> --episode <n> --title "..." --file ep.pdf
fap-ingest video  --series <slug> --episode <n> --title "..." --file ep.mp4 [--source r2|youtube] [--youtube-id <id>]
fap-ingest folder --dir ./content          # bulk mode, see naming convention
fap-ingest usage                            # shows R2 storage used vs budget
fap-ingest verify --series <slug>           # checks every episode in DB exists in storage
```

### 3.2 Folder convention for bulk mode

```
content/
└── <series-slug>/
    ├── series.json                 # { title, description, genres[], status, cover: "cover.jpg" }
    ├── cover.jpg
    ├── comics/
    │   ├── ep-001.pdf
    │   └── ep-002.pdf
    └── videos/
        ├── ep-001.mp4
        └── ep-002.mp4
```

Optional per-episode metadata: `ep-001.json` next to the file (`title`, `publishAt`, `youtubeId`).

### 3.3 Behaviour requirements
- **Idempotent and resumable:** re-running skips episodes already `ready`; resumes after a crash/network drop. Keep a local `.ingest-state.json`.
- **Comic flow (all local):** `pdftoppm -r <PDF_DPI>` → `sharp` to WebP (q80) + 300px thumbnail → upload pages to `episodes/{episodeId}/pages/{n}.webp` → call admin API to save `pages[]` and set `processingStatus = ready`.
- **Video flow (all local):** probe with `ffprobe` → compress with ffmpeg (Section 4) → upload to `videos/{episodeId}/video.mp4` using **S3 multipart upload** with progress bar → generate thumbnail (frame at 10%) → upload → call admin API to save video metadata.
- Authenticates to the API with a long-lived **admin API key** (`INGEST_API_KEY`, stored in `.env`, checked by a dedicated middleware, admin scope only).
- Concurrency limits (pages: 4, uploads: 2) to stay light on the PC.
- Clear logging, a final summary table, non-zero exit code on failures.
- `usage` command sums `sizeBytes` of R2-stored items and warns at **80%** and **95%** of `R2_BUDGET_GB` (default 9, to leave headroom).
- Dry-run flag `--dry-run` that shows what would be converted/uploaded and the estimated size.

## 4. Video compression profile (ffmpeg, configurable)

Defaults (override via `.env` or CLI flags):

```
ffmpeg -i input -vf "scale=-2:720" -c:v libx264 -preset slow -crf 28 \
  -c:a aac -b:a 96k -movflags +faststart -pix_fmt yuv420p output.mp4
```

- `VIDEO_MAX_HEIGHT=720`, `VIDEO_CRF=28`, `AUDIO_BITRATE=96k`
- `--target-mb <n>`: optional two-pass mode to hit an approximate size per episode
- After compression, print before/after size and the **projected total for all episodes** vs the R2 budget
- If the projected total exceeds the budget, the CLI must **recommend** `--source youtube` for remaining episodes (never decide silently)
- `faststart` is mandatory so playback can begin before full download

## 5. Backend changes

### 5.1 Schema updates

```ts
Episode {
  // existing fields stay
  contentType: 'comic' | 'video',            // default 'comic'
  video?: {
    source: 'r2' | 'youtube',
    key?: string,                             // R2 key when source = r2
    youtubeId?: string,                       // when source = youtube
    durationSec: number,
    sizeBytes: number,
    width: number, height: number,
    thumbnailUrl?: string
  },
  storageBytes: number                        // total bytes this episode uses on R2 (pages or video)
}
// unique index becomes (seriesId, contentType, number)

Series {
  hasComics: boolean, hasVideos: boolean      // derived/maintained flags
}

Progress {
  // existing fields stay
  lastPositionSec?: number, durationSec?: number   // for video resume
}
```

### 5.2 New / changed endpoints
- `GET /series/:id/episodes?type=comic|video&order=asc|desc`
- `GET /episodes/:id` → for video returns either `{ source:'r2', streamUrl (signed, TTL from env) }` or `{ source:'youtube', youtubeId }`
- `PUT /progress/:episodeId` accepts `lastPosition` (video) or `lastPage` (comic)
- `GET /home` returns separate rows for **comics** and **videos**
- Admin: `POST /admin/uploads/presign` (single + multipart) for direct browser-to-R2 uploads, `POST /admin/uploads/complete`
- Admin: `GET /admin/storage/usage` (sum of `storageBytes` vs `R2_BUDGET_GB`)
- Ingest-key protected routes mirror the admin episode/series routes needed by the CLI

### 5.3 R2 requirements
- Configure **CORS** on the bucket for the admin panel origin (document the exact steps in `README.md`)
- Signed GET URLs must support **HTTP range requests** (seeking in video)
- Add env vars: `R2_BUDGET_GB`, `INGEST_API_KEY`, `VIDEO_SIGNED_URL_TTL_SECONDS`, `VIDEO_MAX_HEIGHT`, `VIDEO_CRF`

## 6. Admin panel changes
- Series form: toggles for "Has comics" / "Has videos"
- Episode form: choose **Comic** or **Video**; for video choose source **R2 upload** (presigned direct upload with progress bar) or **YouTube ID/URL** (validate and extract ID)
- Storage usage widget on the dashboard (progress bar, warning colors at 80% / 95%)
- Show episode size, duration and processing status in lists
- A manual-upload path still exists for small files, but the **primary workflow is the CLI**

## 7. Mobile changes
- Series details: segmented tabs **Comics | Videos** (hide a tab if none exists)
- Home: separate rows for latest comics and latest videos
- **Video player screen**:
  - R2 source: `expo-video` with native controls, fullscreen, landscape support, resume from `lastPositionSec`, save progress every ~10s and on exit
  - YouTube source: `react-native-youtube-iframe` (official embed player only, no scraping or stream extraction)
  - Auto-play-next prompt at the end, keep screen awake, loading + error + retry states, handle poor network
- History and "Continue" rows show both comics (page) and videos (time) with progress bars
- Offline download for R2 videos is **optional and later**; not available for YouTube-source episodes

## 8. Acceptance criteria for this addendum
1. Phase 1 audit checklist (Section 1) fully green, with fixes logged.
2. From the owner's PC, `fap-ingest folder` ingests a sample series (2 comic PDFs + 2 videos) with no manual DB edits.
3. Re-running the same command skips already-done episodes; interrupting mid-upload and re-running resumes.
4. `fap-ingest usage` and the admin dashboard show the same storage number and warn at thresholds.
5. A video episode on R2 streams with seeking on a real phone; a YouTube-source episode plays in-app.
6. Backend memory/disk usage stays small (no ffmpeg/pdftoppm in the API process).
7. Progress resume works for both comics (page) and videos (time).

## 9. Execution order for Claude Code

1. **Step 0:** Phase 1 audit and fixes (Section 1)
2. **Step 1:** Schema + storage + R2 presign/CORS + usage endpoint (Section 5)
3. **Step 2:** `tools/ingest` CLI, comic flow first, then video flow (Sections 3–4)
4. **Step 3:** Admin panel changes (Section 6)
5. **Step 4:** Mobile video player + Comics/Videos tabs (Section 7)
6. **Step 5:** Continue with **Phase 2 of `PROJECT.md`** (auth, progress, favorites, search, themes), adapted for video where relevant

After each step: app must run, update `CHANGELOG.md`, give me exact commands to test. Ask before any decision not covered here.

## 10. Questions to confirm with the owner (ask in Step 0 if not answered)
- Average video episode length (minutes) and desired quality (480p / 720p)?
- Should any episodes stay public/unlisted on YouTube, or must everything be on R2?
- Is Windows, macOS or Linux the PC OS? (for ffmpeg/poppler install instructions)

### Answers (2026-12-05)
- Video episodes: **~5–10 min, 720p** (defaults `VIDEO_MAX_HEIGHT=720`, `VIDEO_CRF=28`; roughly 40–80 MB per episode, so ~6–12 GB for 150 episodes).
- **YouTube Unlisted overflow is allowed** (official embed player). The CLI recommends it when the projected total exceeds the budget; the owner decides per episode.
- PC OS: **Windows 11** (ffmpeg and poppler installed via winget).
- Development storage: a **local S3-compatible emulator (s3rver)**, same code path as R2. A real R2 bucket is connected later via `.env`.
- Step 5 password reset: a **6-digit code emailed over any free SMTP** (Brevo or a Gmail app password). In development without SMTP, the email is printed to the backend log.
