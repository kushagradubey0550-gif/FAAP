# Google Play release checklist

Work top to bottom. Items marked **(owner)** need your accounts or decisions; everything else is already in the repo.

## 0. Before the first build

- [ ] **(owner) Deployed API over https.** Release builds can't use your PC: Android blocks plain `http` in release builds, and `app.config.ts` refuses to start an EAS build unless `EXPO_PUBLIC_API_URL` is `https://…/api`. Hosting is still an open decision (PROJECT.md §14).
- [ ] **(owner) Final app name.** It's `FAP` now (`EXPO_PUBLIC_APP_NAME` or `app.json`). Play reviews the name together with the content rating, so settle it before the listing goes in.
- [ ] **(owner) Package name.** It's `com.fap.reader` (`app.json` → `android.package`). **You can't change it after the first upload to Play.** If you want a different one, change it now.
- [ ] **(owner) 18+ content.** The age gate is built (date of birth at signup, 13+ to sign up; series flagged **Mature (18+)** in admin are only sent to signed-in adults who turned on Settings → Show mature content, with blurred covers). Flag every mature series before release, and make the content-rating answers in section 4 match.
- [ ] Review the Terms and Privacy texts in admin → **Pages**. The defaults describe what the app collects, but they aren't legal advice.
- [ ] Set the **feedback email** in admin → Pages → Contact. It powers "Send feedback" in the app and the "without the app" path on the account-deletion page.

## 1. Accounts (one time)

- [ ] **(owner)** Google Play Console developer account: https://play.google.com/console (one-time US$25, identity verification takes a few days).
- [ ] **(owner)** Expo account (free): https://expo.dev/signup.
- [ ] _(optional)_ Sentry (free Developer plan): one _React Native_ project → DSN for the app.

## 2. EAS setup (one time, from `mobile/`)

```bash
npm i -g eas-cli
eas login
eas init                      # links the app to your Expo account (writes the project ID into app config)
eas env:create --environment preview    --name EXPO_PUBLIC_API_URL --value https://YOUR-API/api --visibility plaintext
eas env:create --environment production --name EXPO_PUBLIC_API_URL --value https://YOUR-API/api --visibility plaintext
# optional crash reporting:
eas env:create --environment production --name EXPO_PUBLIC_SENTRY_DSN --value https://...ingest.sentry.io/... --visibility plaintext
# optional push (Firebase): google-services.json is git-ignored, so upload it as a file variable (app.config.ts reads it)
eas env:create --environment preview    --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret
eas env:create --environment production --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret
```

`EXPO_PUBLIC_*` values are built into the app, so they're not secrets. Never put the backend's secrets here.

## 3. Builds

| Command                                      | Output | Use                                                                                                                                                                                                                          |
| -------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eas build -p android --profile preview`     | `.apk` | Install on your own phone to test the release build (download link or QR code from EAS)                                                                                                                                      |
| `eas build -p android --profile production`  | `.aab` | Upload to Play. The version code goes up by itself (`autoIncrement`)                                                                                                                                                         |
| `eas submit -p android --profile production` | –      | Uploads the latest production build to the **internal testing** track as a draft (needs a Google service-account key, see https://docs.expo.dev/submit/android/). You can also upload the `.aab` by hand in the Play Console |

The free EAS plan includes a monthly quota of Android builds in a shared queue (builds can wait in line). Check the current numbers at https://expo.dev/pricing.

- [ ] Let **Play App Signing** manage the app signing key (the default for new apps). EAS keeps the upload key; back it up with `eas credentials`.
- [ ] Test the preview APK: sign in, read a comic, play a video, downloads, notifications, deep links (`fap://`), delete account.

## 4. Play Console: app content

- [ ] **Privacy policy URL:** `https://YOUR-API/p/privacy`
- [ ] **Account deletion URL** (Data safety → Data deletion): `https://YOUR-API/p/delete-account`. It explains deleting in the app, and deleting without the app by email (you then delete them in admin → Users → **Delete**, within 30 days).
- [ ] **Ads:** No ads.
- [ ] **App access:** Most of the app works without an account. Give the reviewers a test reader account (email + password) for comments, favorites and badges.
- [ ] **Target audience:** 18+ if any mature series is possible; otherwise 13+ or 16+. Don't pick ages under 13 (that brings in the Families policy).
- [ ] **Content rating (IARC questionnaire):** Pick the category closest to entertainment content (not Game, not Reference/Educational). Answer for the **most mature series you'll publish**:
  - violence, sexual content, crude language as found in your comics and videos;
  - **user interaction: yes**, readers can post comments that other readers see (reporting, blocking and moderation exist);
  - shares location: no; digital purchases: no.
  - If the result is Mature 17+ / PEGI 18: the age gate is live; mention it in the questionnaire's notes (date of birth at signup, mature content off by default and only for adults).
- [ ] **News app:** no. **Government app:** no. **Financial features:** none. **Health:** none.

### Data safety answers

Data is **encrypted in transit** (https), and users **can ask for deletion** (in the app and at the URL above). No data is sold or shared for advertising. Sentry and Firebase only process data on your behalf ("service providers"), which Play doesn't count as sharing.

| Data type (Play's names)                           | Collected                            | Why                                                                                                        | Optional?                                  |
| -------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Personal info → Name                               | Yes                                  | Account management (display name next to comments)                                                         | Optional: only with an account             |
| Personal info → Email address                      | Yes                                  | Account management, password-reset email                                                                   | Optional: only with an account             |
| Personal info → User IDs                           | Yes                                  | Account management                                                                                         | Optional: only with an account             |
| Personal info → Other info (date of birth)         | Yes                                  | Account management (minimum age 13), app functionality (mature content only for adults)                    | Optional: only with an account             |
| App activity → App interactions                    | Yes                                  | App functionality (reading progress, favorites, likes, ratings, streaks), analytics (read counts in admin) | Optional: only with an account             |
| App activity → Other user-generated content        | Yes                                  | App functionality (comments)                                                                               | Optional                                   |
| Device or other IDs                                | Yes                                  | App functionality (push-notification token)                                                                | Optional: only with an account and push on |
| App info and performance → Crash logs, Diagnostics | Yes, **only if a Sentry DSN is set** | App functionality (fixing crashes)                                                                         | Not user-optional                          |

Not collected: location, contacts, photos, files, audio, financial info, health, messages, web history. Passwords are stored as hashes and never shared. Guests' reading progress stays on the phone.

## 5. Store listing

- [ ] **App name** (≤30 characters): the final name from section 0.
- [ ] **Short description** (≤80 characters), draft:
  > Read comics and watch videos, episode by episode. Pick up where you left off.
- [ ] **Full description** (≤4000 characters), draft:
  > Discover series and follow them episode by episode, comics and videos in one app.
  >
  > • Read comics vertically or page by page, left-to-right or right-to-left
  > • Watch video episodes with autoplay for the next one
  > • Continue reading exactly where you stopped, on any phone you sign in on
  > • Download episodes and read or watch offline
  > • Get notified when a series you follow gets a new episode
  > • Like, rate and comment on episodes
  > • Keep a reading streak and earn badges
  > • Dark and light themes, data-saver mode
  >
  > No account needed to start reading. Sign up for free to sync your progress, favorites and badges.
- [ ] **App icon** 512×512: `mobile/store/play-icon-512.png`
- [ ] **Feature graphic** 1024×500: `mobile/store/feature-graphic-1024x500.png`
- [ ] **Phone screenshots** (2–8, PNG or JPEG, each side 320–3840 px, long side at most twice the short side; 9:16 such as 1080×1920 is recommended). Take them from the preview build with **real published content** (Play rejects placeholder art). The emulator's 1080×2400 screens are too tall, so crop them to 1080×1920 (or at most 1080×2160). Suggested set: Home, series page, reader, video player, Badges, downloads.
- [ ] _(optional)_ 7-inch and 10-inch tablet screenshots (the app supports tablets and rotation).
- [ ] **Category:** Comics. **Contact email:** required, shown publicly. **Website:** optional.

## 6. Testing tracks and release

- [ ] Upload the first `.aab` to **Internal testing**, add yourself as a tester, install from the Play link.
- [ ] **(owner)** New _personal_ developer accounts must run a **closed test with at least 12 testers for 14 days in a row** before they can apply for production access. Organization accounts don't have this rule. Plan for it.
- [ ] Apply for production, roll out (a staged rollout, e.g. 20%, is a safe start).
- [ ] After release: watch Sentry (if set up) and admin → Dashboard; answer reviews.

## Regenerating the graphics

`node scripts/generate-icons.cjs` (from `mobile/`) rewrites the app icons in `assets/` and both store graphics here. Replace any PNG with a designed version whenever you like; keep the same sizes.
