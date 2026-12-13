# Run FAP on your Android phone (USB)

Everything runs on this PC: MongoDB, the storage emulator (stands in for Cloudflare R2), the API, the admin panel and Metro. The phone reaches them through `adb reverse` over the USB cable, so every address is plain `localhost` and Wi-Fi doesn't matter.

| Port | What | Set in |
| --- | --- | --- |
| 27017 | MongoDB (Windows service) | `backend/.env` → `MONGO_URI` |
| 4569 | Storage emulator, used in signed image/video URLs | `backend/.env` → `S3_PUBLIC_ENDPOINT=http://localhost:4569` |
| 5000 | API | `mobile/.env` → `EXPO_PUBLIC_API_URL=http://localhost:5000/api` |
| 5173 | Admin panel (browser on the PC only) | `admin/.env` |
| 8082 | Metro (the app's code) | `mobile/.env` → `METRO_PORT=8082` (8081 is used by another project on this PC) |

`npm run phone` reads these files and sets up `adb reverse` for the API, storage and Metro ports, so changing a port means editing only that file.

## Every day

Open 4 terminals (PowerShell or Git Bash), each starting in `C:\Users\kusha\Downloads\FAAP`.

```bash
# 1. Storage emulator
cd backend
npm run dev:s3

# 2. API
cd backend
npm run dev

# 3. Admin panel → http://localhost:5173 (admin@fap.local / admin12345)
cd admin
npm run dev

# 4. Phone: plug in, unlock, then:
cd mobile
npm run phone
```

`npm run phone` checks that the phone shows up in `adb devices`, runs `adb reverse` for ports 8082, 5000 and 4569, starts Metro, and opens the app in **Expo Go** on the phone. The first load bundles the app (about 30 s); later loads are fast. Press `r` in that terminal to reload the app, `Ctrl+C` to stop.

Check that everything is up:

```bash
curl localhost:5000/health                                 # {"success":true,...}
curl -s -o /dev/null -w "%{http_code}\n" localhost:4569/fap  # 200
adb reverse --list                                         # tcp:8082, tcp:5000, tcp:4569
```

MongoDB runs as a Windows service and starts with Windows. If it doesn't: `net start MongoDB` in an administrator terminal.

## Adding content

Put a series in `content/<series-slug>/` (see `tools/ingest/README.md`), then:

```bash
cd tools/ingest
npx tsx src/index.ts --dry-run folder --dir ../../content   # check: page counts, sizes, nothing uploaded
npx tsx src/index.ts --publish folder --dir ../../content   # convert, upload, publish
npx tsx src/index.ts verify --series <series-slug>          # every stored file is there
```

Episode files must be named `ep-001.pdf`, `ep-002.pdf` … in `comics/` and `ep-001.mp4` … in `videos/`; anything else is skipped with a warning. Re-running skips finished episodes.

**18+ series** (`"mature": true` in `series.json`) only show in the app for a signed-in adult with **Profile → Settings → Show mature content** on, with blurred covers until tapped. Locally, the test account `kim.test@example.com` / `kimpass123` has this set up.

## Common problems

| What you see | Fix |
| --- | --- |
| `npm run phone` says "No phone found" | Unlock the phone, set USB mode to **File transfer**, check Developer options → **USB debugging** is on, re-plug. `adb devices` must show `device` |
| "Phone is unauthorized" | Unlock the phone and tap **Allow** on the "Allow USB debugging?" prompt (tick "Always allow from this computer") |
| Expo Go: "Could not connect to the server" / "Network request failed" after re-plugging the cable | `adb reverse` is reset when the phone disconnects. Run `npm run phone:reverse` (in `mobile/`), then press `r` in the Metro terminal |
| App opens but lists are empty or show an error | The API isn't running (terminal 2) or port 5000 isn't reversed (`adb reverse --list`) |
| Covers or comic pages don't load, videos don't play | The storage emulator isn't running (terminal 1), or port 4569 isn't reversed, or `S3_PUBLIC_ENDPOINT` in `backend/.env` isn't `http://localhost:4569` |
| "Port 8082 is being used" | Another Metro is running. Close it, or change `METRO_PORT` in `mobile/.env` and run `npm run phone` again |
| Expo Go asks to update / "incompatible SDK" | The app uses Expo SDK 58. Install the matching Expo Go: `adb install -r %USERPROFILE%\.expo\android-apk-cache\Expo-Go-58.0.6.apk`, or press `a` in the Metro terminal |
| Admin: "Port 5173 is in use" or a lock error | `npm run dev -- --bypass-lock` |
| A series you ingested isn't in Library | It's 18+ (see above), or `"published": false` in its `series.json` (set it to true and re-run the ingest, or publish it in the admin panel) |
| `adb` isn't recognized | Use the full path `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`, or `winget install Google.PlatformTools`. `npm run phone` finds it by itself |

## Using Wi-Fi instead of USB

Phone and PC on the same Wi-Fi, without the cable: find the PC's IP (`ipconfig`, e.g. `192.168.1.20`), then set `EXPO_PUBLIC_API_URL=http://192.168.1.20:5000/api` in `mobile/.env` and `S3_PUBLIC_ENDPOINT=http://192.168.1.20:4569` in `backend/.env`. Restart the API and run `npx expo start --lan --port 8082` in `mobile/`, then scan the QR code with Expo Go. Windows Firewall must allow Node on private networks. Switch the two values back to `localhost` for USB.
