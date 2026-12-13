# FAP mobile app

Expo SDK 58 (React Native 0.88) + TypeScript, React Navigation, TanStack Query, Zustand, expo-image, expo-video, react-native-youtube-iframe, Gesture Handler 3 + Reanimated 4. Everything runs in **Expo Go** (no dev build needed).

## Run on your phone (Expo Go)

1. Start the backend (`cd ../backend && npm run dev`). It listens on all interfaces, port 5000.
2. `npm install`, then `npx expo start`.
3. Install **Expo Go** on Android and scan the QR code. Your phone must be on the same Wi-Fi as the computer.

The app derives the API address from the dev server: if Metro runs at `192.168.1.5:8081`, the API is `http://192.168.1.5:5000/api`. Override it with `EXPO_PUBLIC_API_URL` in `.env` (see `.env.example`).

**Windows firewall:** if the app shows "Can't reach the server", allow inbound TCP 5000. From an admin PowerShell:

```powershell
New-NetFirewallRule -DisplayName "FAP API (dev)" -Direction Inbound -Protocol TCP -LocalPort 5000 -Action Allow -Profile Private
```

Android emulator: `npx expo start --android`.

## Structure

```
src/
  api/          fetch client, types, React Query hooks
  components/   shared UI + reader/ (ZoomableView, PageImage, Vertical/HorizontalReader, overlay, end card)
  hooks/        reader system hooks (brightness, screenshot blocking), useLatest
  navigation/   root stack + 5 tabs (Home, Library, Favorites, History, Profile), auth modals, route types
  screens/      Home, Library, Favorites, History, Profile, Settings, SeriesDetails, Reader, Video, Comments,
                Notifications, Downloads, Blocked users, Badges, Page (About/Contact/Terms/Privacy),
                DeleteAccount, Onboarding; auth/ (Login, Register, ForgotPassword)
  services/     account.ts: sign in/up/out, delete account, password reset, progress + favorites + settings sync;
                streak.ts: daily streak + badges; monitoring.ts: Sentry (off without a DSN)
  store/        Zustand, persisted: session (SecureStore), settings, progress, favorites, reader overrides
  theme/        dark + light palettes, makeStyles/useColors, spacing, typography
```

## Reader

- **Vertical** (webtoon) continuous scroll, or **horizontal** page-by-page with **LTR/RTL**. Which one is used: a switch made in the overlay for that series wins, then the global choice in Settings, then the series default (set in admin).
- Pinch zoom, double-tap zoom and pan while zoomed. At 1× the list scrolls or swipes normally.
- Tap the centre for the overlay: title and back, page counter and scrub slider, brightness, mode and direction, prev/next episode. In horizontal mode, tap the left or right third to turn pages (mirrored for RTL).
- Keeps the screen awake. The status bar hides with the overlay. Screenshots are blocked when the backend sets `READER_SCREENSHOT_BLOCK=true`.
- Pages are cached on disk by a stable `cacheKey`, so they stay cached when signed URLs are refreshed. Neighbouring pages preload through list virtualization, and the next episode's first 3 pages preload near the end (off in **Data saver**).
- Each page shows a skeleton while loading and a **Retry** button if it fails (retry fetches fresh signed URLs). The end card offers next episode and back to series.

## Home and series

- **Home** (tab): featured banners, **Continue** (latest unfinished comic or video per series, with a progress bar: page X of Y, or time left), **Latest comics**, **Latest videos** (duration badge), Popular and genre rows. Pull to refresh.
- **Series details:** a **Comics | Videos** switch, shown only when the series has both; it opens on whichever type exists. The main button reads *Start reading/watching* or *Continue … · Ep N*. Rows show pages or duration, a progress bar and *Read* / *Watched*.

## Video player

- **Stored videos (R2 / local S3):** `expo-video` with native controls (seek, ±skip, fullscreen). Rotating the phone gives a full-screen landscape player; the fullscreen button forces landscape for landscape videos.
- **YouTube (unlisted overflow):** the official iframe embed only, via `react-native-youtube-iframe`. No scraping or downloading.
- **Resume:** opens where you left off (unless the episode was finished). The position is saved every ~10 s, on pause, when the app goes to the background and when leaving the screen. Watching ≥95% marks it watched.
- **Up next:** at the end, a 5-second countdown to the next video, with *Play now* and *Cancel* (with **Autoplay next** off in Settings, no countdown). Prev/Next buttons sit under the player.
- The screen stays awake. Loading spinner while buffering; on error, *Try again* fetches a fresh signed URL and resumes at the same second.

## Accounts, progress and sync

- **Guests** can read and watch everything. Progress and favorites stay on the device.
- **Sign up / sign in** (Profile tab or the banners on Favorites and History). Guest progress and favorites are merged into the account; a new account keeps the guest's settings, and signing in applies the account's settings.
- **Sync:** each progress change is sent ~2 s later (`PUT /progress/:id`). A full sync (`POST /progress/sync` + `/favorites/sync`) runs at sign-in, at app start and every time the app returns to the foreground; pull to refresh on History/Favorites also syncs. For each episode, the newest save wins.
- **Resume on another device:** the reader and player start from the newer of this device's save and the account's (`progress` on `GET /episodes/:id`, fetched fresh when you open an episode).
- **Sign out** removes the account's progress and favorites from the device (they stay in the account); settings stay.
- **Forgot password:** email → 6-digit code from the email (in dev without SMTP it's printed in the backend log) → new password. This signs out other devices.
- Tokens are kept in the OS keystore (`expo-secure-store`); an expired access token is refreshed automatically.

## Age gate (mature series)

- **Sign up** asks for the date of birth (DD / MM / YYYY); you must be 13 or older. It can't be changed later in the app (an admin can correct it).
- **Settings → Content → Show mature content (18+)**, off by default. Guests are asked to sign in; accounts without a date of birth (made before the age gate) are asked for it once; under-18s see it disabled.
- When it's on, mature series show up with **blurred covers** and an "18+ · Tap to show" veil everywhere (home, library, series page, history, inbox, downloads, up next). Tapping asks once per series; the choice is remembered on this phone and cleared on sign-out or when the setting is turned off.
- The server does the real filtering: with the setting off, mature series never reach the phone (and continue/history/downloads hide the ones already stored).

## Library, favorites, history, settings

- **Library:** title search (debounced), All / Comics / Videos, a filter panel (status, genre) with an active-filter count, sort Latest / Popular / A–Z, infinite scroll.
- **Favorites:** the heart on a series page; the tab shows them newest first.
- **History:** everything read or watched, newest first, filterable by type, with progress and "Page 3 of 4" / "2:10 left".
- **Settings:** theme (dark, light, system), reading mode and direction (or series default), autoplay next video, data saver, notifications, downloads storage, clear image cache. The reader and video player always stay dark.

## Likes, ratings and comments (Phase 3)

- **Like, rate (1–5 stars), comment and share** from the bar under the video, or from the end card after a comic's last page. Guests see the counts; tapping asks them to sign in.
- **Comments:** newest first, one level of replies ("View 2 replies"), up to 1000 characters. Long-press or ⋯ on a comment: *Delete* (your own), or *Report…* (Spam or advertising, Harassment or hate, Spoiler, Something else) and *Block user* (someone else's). Blocked people's comments and replies disappear for you; unblock them in Profile → Blocked users.
- A comment with 3 reports is hidden until a moderator reviews it in the admin panel.

## Notifications (Phase 3)

- **Inbox:** the bell on Home (with an unread badge) opens Notifications: new episodes of your favorites, new series and announcements. Tapping one opens the series, comic or video. Guests see the announcements for everyone. The badge refreshes when Home comes back into view and when the app returns to the foreground.
- **Settings → Notifications:** *New episodes of favorites* and *New series*. They're saved to your account and apply to both the inbox and push.
- **Push** needs Firebase and a development build. It doesn't work in Expo Go: Expo Go on Android can't receive remote push since SDK 53, so the app skips registration there.
  1. Put `google-services.json` from Firebase in `mobile/` (see backend/README.md, "Push notifications"). The file is git-ignored.
  2. Install Android Studio's SDK and JDK 17, then set `JAVA_HOME`. For example, in PowerShell: `$env:JAVA_HOME="C:\Program Files\Microsoft\jdk-17.0.17.10-hotspot"`.
  3. `npx expo run:android` builds and installs the app on the emulator or a USB-connected phone. Sign in and allow notifications; the device registers its token (`POST /me/fcm-token`). Signing out removes the token.
  4. Tapping a push opens the right screen, even from a cold start.

## Downloads (Phase 3)

- Comics and uploaded (R2) videos can be downloaded with the arrow button on each episode row, which shows the size (e.g. "21.5 MB"). YouTube episodes have no button and are online-only.
- Downloads run one episode at a time and show progress; tap to cancel, or retry after a failure. Files are fetched straight from storage with the same signed URLs the reader uses, and saved in the app's private folder.
- **Profile → Downloads** lists them with the total size. Tap ⋯ on a row to remove one, or use *Delete all*. **Settings → Downloads** shows the count and the storage they use.
- Opening a downloaded episode always uses the local files, so it works with no connection ("Downloaded" badge). Progress made offline syncs later.

## Deep links and sharing (Phase 3)

- The share button opens the system share sheet with a link to the backend's share page (`<API host>/s/series/<id>`, `/s/read/<id>`, `/s/watch/<id>`). That page shows the title and cover (link previews use its Open Graph tags) and opens the app.
- App links: `fap://series/<id>`, `fap://read/<episodeId>`, `fap://watch/<episodeId>`, `fap://notifications`, `fap://home`.
- In Expo Go, use the `exp://` form, e.g. `exp://127.0.0.1:8081/--/series/<id>`. To test on the emulator:
  `adb shell am start -a android.intent.action.VIEW -d "exp://127.0.0.1:8081/--/watch/<episodeId>"`.
- Opening `https://` share links straight in the app (verified Android App Links) needs a domain of your own; until then the share page hands over through `fap://` (see [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md), "Links into the app").

## Streaks, badges and recommendations (Phase 4)

- **Streak:** a signed-in reader's streak grows by one for each day (the phone's date) they open a comic or video episode. Missing a day starts it again. Guests don't have streaks. If the phone is offline, the day is remembered and sent later.
- **Badges:** 10 badges (first episode, 3/7/30-day streak, 10/50/100 episodes, a finished series, first comment, first rating), computed by the server. Profile shows a streak card ("3-day streak · Best 5 · 4 of 10 badges") that opens *Streak & badges* with progress for every badge. A "Badge earned" banner slides in at the top when a new one is earned (tap it to open the badges). Badges already earned on another phone aren't announced again.
- **More like this:** series pages end with a row of similar series (shared genres, then popular ones).

## Onboarding, pages, feedback and account deletion (Phase 4)

- **First launch:** a three-slide introduction (Skip / Next) ending with *Create a free account*, *Start reading as a guest* or *I already have an account*. Signed-in readers never see it. To see it again, clear the app's data.
- **Pages:** Profile → About, Contact & feedback, Terms of Use, Privacy Policy. The text is edited in the admin panel (Pages) and cached for an hour; pull down to refresh. The Register screen links to Terms and Privacy.
- **Send feedback:** on the Contact page, once a feedback email is set in admin. It opens the email app with the app version, Android version and phone model filled in.
- **Delete account:** Profile → Delete account (signed in). Lists what's removed, asks for the password, then a final confirmation. Everything on the server is deleted right away; the app returns to guest mode. Downloads and settings on the phone stay until removed.

## Splash, crash screen and crash reporting (Phase 4)

- A branded splash screen stays up until the saved session and settings are loaded (`assets/splash-icon.png`, configured in `app.json`).
- If a screen crashes, the app shows "Something went wrong" with *Restart the app* instead of closing.
- **Sentry (optional, free plan):** create a *React Native* project on [sentry.io](https://sentry.io), put its DSN in `EXPO_PUBLIC_SENTRY_DSN=` in `.env`, and restart with `npx expo start --clear`. Without a DSN nothing is sent. Reports include the error, app version and device model; the reader's name and email are never attached, and signed media links lose their query string. Screenshots and view hierarchy are off. In Expo Go only JavaScript errors are reported; native crashes need a dev or release build.

## Release build and Play Store (Phase 4)

- Builds run on **EAS Build (free tier)**, not on your PC. `eas.json` has two profiles: `preview` makes an installable `.apk` for testing, `production` makes the `.aab` for Google Play (the version code goes up by itself).
- A release build needs the **deployed https API**: set `EXPO_PUBLIC_API_URL` once per EAS environment with `eas env:create`. `app.config.ts` stops the build with that exact command if it's missing or not `https://…/api` (Android release builds block plain http).
- The app icon, adaptive icon layers, favicon and the store graphics (512 px icon, 1024×500 feature graphic in `store/`) come from `node scripts/generate-icons.cjs`. Swap in designed PNGs of the same sizes any time.
- Step-by-step release guide, listing text drafts and the Data safety answers: [`store/PLAY_STORE_CHECKLIST.md`](store/PLAY_STORE_CHECKLIST.md).

Sharing the APK directly instead of (or before) the Play Store, and building against the deployed API: [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md), steps 8–9.

## Scripts

`npx expo start`, `npx tsc --noEmit`, `npx expo lint`, `npx expo-doctor`.
