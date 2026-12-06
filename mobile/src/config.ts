import Constants from 'expo-constants';

/** Display name — set once in app.config.ts. */
export const APP_NAME: string = Constants.expoConfig?.name ?? 'FAP';

/**
 * Backend URL. In development the phone reaches the backend on the same LAN IP
 * as the Expo dev server (hostUri looks like "192.168.1.20:8081"), port 5000.
 * Set EXPO_PUBLIC_API_URL to override (e.g. a deployed backend).
 */
function resolveApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host ?? 'localhost'}:5000/api`;
}

export const API_URL = resolveApiUrl();
