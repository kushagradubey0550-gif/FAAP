# fap-ingest: local ingest CLI

Runs on **your PC**. It converts comics (PDF → WebP pages) and compresses videos (ffmpeg), then uploads the results **straight to storage** (Backblaze B2 in production, Cloudflare R2, or the local S3 emulator) using presigned URLs. The API only records metadata; it never receives large files and never runs pdftoppm or ffmpeg.

## Setup (Windows)

```powershell
winget install oschwartz10612.Poppler   # pdftoppm + pdfinfo
winget install Gyan.FFmpeg              # ffmpeg + ffprobe
```

```bash
cd tools/ingest
npm install
cp .env.example .env        # set INGEST_API_KEY (same value as backend/.env) and API_URL
npm run build && npm link   # optional: installs the global `fap-ingest` command
```

Without `npm link`, run commands as `npm run ingest -- <command> …`. If the tools aren't on PATH, put their full paths in `.env` (`PDFTOPPM_PATH`, `PDFINFO_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH`).

The API must have direct uploads enabled (`STORAGE_DRIVER=s3`, plus `npm run dev:s3` in development) and the same `INGEST_API_KEY`.

## Commands

```bash
fap-ingest comic  --series <slug> --episode <n> --title "..." --file ep.pdf
fap-ingest video  --series <slug> --episode <n> --title "..." --file ep.mp4 [--source storage|youtube] [--youtube-id <id|url>] [--target-mb <n>]
fap-ingest folder --dir ./content [--series <slug>] [--only comics|videos] [--target-mb <n>]
fap-ingest usage                     # storage used vs the budget (warns at 80% / 95%), B2 download allowance
fap-ingest status --series <slug>    # episodes as the server records them (database only: no B2 calls)
fap-ingest budget [--set B=3579,C=0] # today's B2 calls by class (GMT day) vs the stop limits
fap-ingest verify --series <slug> --yes  # every file the DB references exists in storage (1 B2 Class B call per file)
```

Global flags (put them before the command): `--dry-run` (convert nothing, upload nothing, show page counts and estimated sizes), `--force` (re-ingest episodes that are already ready), `--publish` (publish after a successful ingest). Video-only: `--allow-over-budget`.

The process exits non-zero if any episode failed. A summary table is printed at the end.

## Folder mode layout

```
content/
└── <series-slug>/                 # folder name = series slug (lowercase, digits, dashes)
    ├── series.json                # { "title", "description", "genres": [], "status", "cover": "cover.jpg",
    │                              #   "readingMode": "vertical|horizontal", "readingDirection": "ltr|rtl", "published": false,
    │                              #   "mature": false }   (true = 18+, see below)
    ├── cover.jpg
    ├── comics/
    │   ├── ep-001.pdf
    │   └── ep-001.json            # optional: { "title", "publishAt" }
    └── videos/
        ├── ep-001.mp4
        ├── ep-001.json            # optional: { "title", "publishAt", "youtubeId", "source": "storage"|"youtube" }
        └── ep-002.json            # youtubeId and no media file = YouTube-only episode
```

The series is created if it doesn't exist yet. The cover is re-uploaded when the file changes. `"mature": true` marks an 18+ series (only adults who turned on *Show mature content* see it); unlike the other fields, this one is also applied to an existing series when it changes, and leaving it out keeps whatever the admin panel set. `publishAt` (ISO date) marks the episode as scheduled; automatic publishing arrives with the Phase 3 scheduler.

Try it with generated sample content (2 PDFs + 2 videos):

```bash
npm run make-sample                               # → ./sample-content
npm run ingest -- --dry-run folder --dir sample-content
npm run ingest -- --publish folder --dir sample-content
```

## Production (`--env production`)

```bash
cp .env.production.example .env.production      # git-ignored; set INGEST_API_KEY (Render → fap-api → Environment)
npx tsx src/index.ts --env production --dry-run folder --dir ../../content
npx tsx src/index.ts --env production --publish folder --dir ../../content
npx tsx src/index.ts --env production usage
```

`--env <name>` reads `.env.<name>` instead of `.env`, and every run starts with `→ API <url>  (<file>)` so you always see which server you're writing to. `.env.production` has its own resume-state file and `DEFAULT_VIDEO_SOURCE=youtube`.

**Where videos go:** a video with a `youtubeId` in its `ep-NNN.json` is always a YouTube episode. Otherwise its `"source"` (`"storage"` or `"youtube"`) decides, else `--source`, else `DEFAULT_VIDEO_SOURCE` (`storage` in `.env`, `youtube` in `.env.production`). A YouTube episode without an id stops with the steps below; nothing is uploaded. `storage` means the S3 bucket (`r2` is accepted as the old name).

## Videos on YouTube

1. https://studio.youtube.com → **Create → Upload videos** → pick `videos/ep-001.mp4`.
2. Details: title as you like; audience "not made for kids" unless it is. Under **Show more**, keep **Allow embedding** on (the app uses YouTube's embedded player).
3. **Visibility → Unlisted → Save** (Private videos don't play in the app; Unlisted ones don't show in YouTube search).
4. Copy the link, e.g. `https://youtu.be/AbCdEfGhIjK`. The id is the 11 characters after `youtu.be/` (or after `watch?v=`).
5. `videos/ep-001.json`:
   ```json
   { "title": "The first episode", "youtubeId": "AbCdEfGhIjK" }
   ```
   The whole link is accepted too. Keep `ep-001.mp4` next to it if you want the CLI to make the episode thumbnail from it (nothing else is uploaded); without it the app uses YouTube's thumbnail.
6. Run the folder command again. The episode is recorded as a YouTube episode and uses 0 B of storage.

YouTube's rules apply: sexually explicit content isn't allowed there, and **age-restricted** videos can't be played in embedded players, so they won't play in the app.

## What happens

**Comics:** `pdftoppm -r PDF_DPI` → `sharp` WebP (quality 80) + 300 px thumbnail + 16:9 episode thumbnail (4 pages in parallel) → presigned PUTs (2 at a time) → `complete` (the server checks every page exists) → ready.

**Videos:**

1. `ffprobe`
2. `ffmpeg -vf scale=-2:'min(720,ih)' -c:v libx264 -preset slow -crf 28 -c:a aac -b:a 96k -movflags +faststart -pix_fmt yuv420p`. It never upscales; `--target-mb` switches to two-pass.
3. The before/after size and budget are printed.
4. Thumbnail from the frame at 10% of the duration.
5. Multipart upload in 10 MB parts, 2 at a time.
6. `complete`.

YouTube episodes skip compression and upload: only the id is stored, plus a thumbnail if a file is given.

## Resume and idempotency

- Episodes that are already **ready** are skipped (use `--force` to redo them).
- `.ingest-state.json` (in the current folder) records uploaded page files and finished multipart parts with their ETags. It's written atomically, so a crash can't corrupt it.
- Converted pages and compressed videos are cached in `WORK_DIR` (default `%TEMP%\fap-ingest`) until their upload completes. A re-run after a crash or a network drop reuses the conversion and uploads only the missing files or parts. If the storage upload session has expired, the upload starts over automatically.

## Backblaze B2 daily call budget

B2's free tier allows **2,500 Class B** (downloads, HeadObject) and **2,500 Class C** (listing) calls a day; **Class A** (uploads, deletes) is free and unlimited. Caps reset at **00:00 GMT (5:30 AM IST)**.

- **Normal ingest uses no Class B or C calls.** Pages, thumbnails and covers go straight to B2 with presigned PUTs (Class A), and the CLI reports each file's size to `/uploads/complete`, so the API trusts them instead of checking every file. Covers are resized here and uploaded directly too; no media passes through the API.
- **Counting:** the state file keeps today's counts: every PUT is Class A, and the API reports what it used per request (`X-Storage-Calls: A=…;B=…;C=…`). `fap-ingest budget` shows them; `--set` copies the B2 dashboard's numbers in.
- **Stopping:** a run stops cleanly at `B2_DAILY_LIMIT_B` / `B2_DAILY_LIMIT_C` (default 2,000 each) with "run again after 5:30 AM IST". Re-running resumes where it stopped.
- **Gentle on the API:** API calls run one at a time with `API_DELAY_MS` (default 300 ms) between them, and retry with backoff (5 s → 90 s) while a free host wakes up or restarts. Uploads to B2 run `UPLOAD_CONCURRENCY` at a time.
- **Reading in the app also uses Class B:** the phone downloads each page, cover and thumbnail from B2 once (1 Class B each), then reuses its disk cache. `verify` costs 1 Class B per file, so it asks for `--yes` and refuses when today's budget can't cover it; `status` checks the database instead.

## Storage budget

B2's and R2's free tiers are 10 GB; the API budget is `STORAGE_BUDGET_GB` (default 9). On Backblaze B2, `usage` also shows the free download allowance (3× what you store, per month) and how many comic reads and video views fit in it.

- **Folder mode:** before each video stored in the bucket it prints the projected total for the remaining episodes, using the compression ratio measured so far. If that won't fit, it **recommends** which episodes to host on YouTube (add `youtubeId` to their `ep-NNN.json`). It never switches them by itself.
- **Hard limit:** an upload that would push storage over the budget is refused with that advice, unless you pass `--allow-over-budget`.
- `fap-ingest usage` and the admin dashboard read the same server number.

## Tuning (`.env`)

| Variable | Default | |
|---|---|---|
| `VIDEO_MAX_HEIGHT` | 720 | output height cap |
| `VIDEO_CRF` | 28 | lower = better quality and bigger files |
| `VIDEO_PRESET` | slow | x264 speed/size trade-off |
| `AUDIO_BITRATE` | 96k | |
| `PDF_DPI` / `WEBP_QUALITY` / `THUMB_WIDTH` | 130 / 80 / 300 | match the server pipeline |
| `PAGE_CONCURRENCY` / `UPLOAD_CONCURRENCY` | 4 / 2 | keeps the PC responsive |

## Development

`npm test` (scanner, budget plan, ffmpeg args, state store), `npm run typecheck`, `npm run lint`.

`INGEST_SIMULATE_CRASH_AFTER_PARTS=N` makes the CLI exit after N uploaded parts, to test resume.
