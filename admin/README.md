# FAP admin panel

React 19 + Vite + TypeScript, React Router, TanStack Query, Zustand, Axios.

## Setup

```bash
cp .env.example .env     # VITE_API_URL (default http://localhost:5000/api), VITE_APP_NAME
npm install
npm run dev              # http://localhost:5173
```

The backend must allow this origin in `CORS_ORIGINS` (the default `.env` does). Sign in with the seeded admin (`admin@fap.local` / `admin12345`).

## What you can do (Phase 1)

- **Series**: list and search, create, edit (title, description, genres, status, default reading mode and direction, published, featured), upload cover (2:3) and banner (16:9), delete (removes all episodes and files).
- **Episodes**: add (number defaults to the next one), edit, upload a PDF by drag-and-drop with upload progress. Processing status (`uploaded → processing → ready / failed`) refreshes every 2 s while a job runs. Retry or reprocess, publish or unpublish (only `ready` episodes), custom thumbnail, page preview grid, delete.

### Added in addendum Step 3 (video + storage)
- **Dashboard** (home page): storage used vs the R2 budget. The bar turns amber at 80% and red at 95%; it's the same number as `fap-ingest usage`.
- **Series:** "Comics" / "Videos" are **read-only indicators**, set by the server when a published comic or video exists. The episode list has All / Comics / Videos filters and shows type, pages or duration, size and status. New episodes are Comic or Video, numbered separately.
- **Video episodes:**
  - **Upload MP4:** straight from the browser to storage (multipart, progress, cancel). The thumbnail is taken from the video at 10%, and the upload is refused if it would exceed the budget.
  - **YouTube:** paste an ID or URL; it's validated, and the official embed is shown as a preview.
- **Comic episodes:** the PDF upload is meant for small files and only works where the server allows conversion (development). In production the page shows the ingest-CLI command instead. Bulk work goes through `tools/ingest`.

### Added in Phase 3 (engagement)
- **Dashboard:** the range picker (7 / 30 / 90 days) drives stat tiles (readers, active readers, reads, likes, comments, open reports), daily charts, top series, top-rated and most-read episodes. Storage and the content summary are still shown. Reads count signed-in readers' first opens of each episode.
- **Moderation:** reported comments grouped per comment with reasons and notes. Actions: *Dismiss* (keep it, and unhide it if it was auto-hidden), *Hide*, *Delete*, each optionally with *ban author*. Below that, a search across all comments with hide / unhide / delete.
- **Users:** search by name or email, filter banned. *Ban* signs the user out on every device and stops their pushes; *Unban* restores access.
- **Notifications:** send an announcement to everyone, optionally linked to a series or episode. The history shows what was sent automatically and by hand, with push delivered / failed counts. A banner says whether push (Firebase) is configured.
- **Scheduling:** an episode that isn't published shows *Schedule for* (date and time). At that time the server publishes it and notifies readers who favorited the series. *Cancel schedule* undoes it.

### Added in Phase 4 (polish)
- **Pages:** edit About, Contact, Terms of Use and Privacy Policy (title and text). A formatting guide sits next to the editor (`#` headings, `-` lists, `**bold**`, links). *Save* publishes the text to the app (readers see it within an hour, or right away after pulling down to refresh) and to the public web page; *Open public page* shows it at `<API host>/p/<page>`. *Reset to default* brings back the built-in text. The Contact page also has the **feedback email** that "Send feedback" in the app writes to; leave it empty to hide the button. Switching pages with unsaved changes asks first.
- **Users → Delete:** deletes a reader's account and all their data (the same as *Delete account* in the app). Use it for deletion requests that arrive by email. You type the user's email to confirm; admin accounts can't be deleted.
- **Play Store:** use `<API host>/p/privacy` as the privacy-policy URL and `<API host>/p/delete-account` as the account-deletion URL. Review the default Terms and Privacy texts before launch; they describe what the app collects but are not legal advice.

### Age gate
- **Series → Mature (18+):** a checkbox on the series form (an 18+ badge in the list). Mature series are hidden from guests and under-18 readers, and from adults until they turn on "Show mature content" in the app. The ingest CLI sets it from `"mature": true` in `series.json`.
- **Users → Age:** each reader's age (from the date of birth given at signup) and an 18+ badge if they turned mature content on. Click the age (or "Not set") to correct or clear a date of birth; readers can't change it themselves.

Hosting the panel: a Render static site, see [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md). `VITE_API_URL` is built into the files, so redeploy after changing it.

Browser uploads need the bucket's CORS rule to allow this origin and expose `ETag` (`npm run dev:s3` sets this up locally; see backend/README.md for R2).

Sessions persist in localStorage. Expired access tokens are refreshed automatically, with one shared refresh request at a time.

## Scripts

`npm run dev`, `npm run build`, `npm run preview`, `npm run typecheck`, `npm run lint`.
