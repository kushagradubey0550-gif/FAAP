/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * The app's display name lives here (default "FAP"), overridable with EXPO_PUBLIC_APP_NAME.
 * JS code reads it back through expo-constants (see src/config.ts), so this is the only place to change it.
 *
 * Push notifications (Phase 3): drop the Firebase file `google-services.json` next to this file and
 * build the app (`npx expo run:android` or EAS). Without it the app builds and runs normally,
 * just without push (the in-app inbox still works). The file is git-ignored, so EAS cloud builds get it
 * from a file variable instead: `eas env:create --environment preview --name GOOGLE_SERVICES_JSON
 * --type file --value ./google-services.json` (EAS then sets GOOGLE_SERVICES_JSON to its path).
 */
const GOOGLE_SERVICES = './google-services.json';

function googleServicesFile(): string | undefined {
  if (process.env.GOOGLE_SERVICES_JSON) return process.env.GOOGLE_SERVICES_JSON;
  return fs.existsSync(path.join(__dirname, GOOGLE_SERVICES)) ? GOOGLE_SERVICES : undefined;
}

/**
 * Release builds (EAS sets EAS_BUILD_PROFILE) have no dev server to find the API from, and Android blocks
 * plain http in release builds, so they need the deployed https API address. Set it once per EAS
 * environment: `eas env:create --environment production --name EXPO_PUBLIC_API_URL --value https://…/api`.
 */
function checkReleaseEnv() {
  const profile = process.env.EAS_BUILD_PROFILE;
  if (!profile) return;
  const api = process.env.EXPO_PUBLIC_API_URL ?? '';
  if (!/^https:\/\/.+\/api$/.test(api)) {
    throw new Error(
      `EXPO_PUBLIC_API_URL must be the deployed API address (https://…/api) for the "${profile}" build; got "${api}". ` +
        `Add it with: eas env:create --environment ${profile} --name EXPO_PUBLIC_API_URL --value https://YOUR-API/api`,
    );
  }
}

export default ({ config }: ConfigContext): ExpoConfig => {
  checkReleaseEnv();
  const googleServices = googleServicesFile();
  return {
    ...config,
    name: process.env.EXPO_PUBLIC_APP_NAME || 'FAP',
    slug: config.slug ?? 'fap',
    android: {
      ...config.android,
      ...(googleServices ? { googleServicesFile: googleServices } : {}),
    },
    plugins: [...(config.plugins ?? []), ['expo-notifications', { color: '#ff6b4a' }]],
  };
};
