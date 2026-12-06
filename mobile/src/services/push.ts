/**
 * Push notifications (Firebase Cloud Messaging through expo-notifications).
 *
 * Expo Go can't receive remote push on Android (removed in SDK 53), and even importing
 * expo-notifications there logs warnings, so the module is loaded lazily and only in a
 * development or release build. In Expo Go readers still get everything in the in-app inbox.
 *
 * Real delivery needs a Firebase project: `google-services.json` in mobile/ (picked up by
 * app.config.ts) and FCM_SERVICE_ACCOUNT_JSON on the backend. See mobile/README.md.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';
import { apiSend } from '../api/client';
import { isSignedIn } from '../store/auth';

type NotificationsModule = typeof import('expo-notifications');

const TOKEN_KEY = 'push-token';
// Android only for now: on iOS getDevicePushTokenAsync returns an APNs token, which the backend's
// FCM sender can't use without the Firebase iOS SDK (see mobile/README.md → Push notifications).
export const pushSupported = Platform.OS === 'android' && !isRunningInExpoGo();

let loading: Promise<NotificationsModule | null> | null = null;

function notifications(): Promise<NotificationsModule | null> {
  if (!pushSupported) return Promise.resolve(null);
  loading ??= import('expo-notifications')
    .then((N) => {
      // Show notifications that arrive while the app is open, too.
      N.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: false,
          shouldSetBadge: false,
        }),
      });
      return N;
    })
    .catch(() => null);
  return loading;
}

export type PushStatus = 'registered' | 'denied' | 'unsupported' | 'failed';

/**
 * Asks for permission (Android 13+ / iOS) and registers this device with the account.
 * Safe to call repeatedly (sign-in, app start, token refresh).
 */
export async function registerPush(opts: { ask?: boolean } = { ask: true }): Promise<PushStatus> {
  if (!isSignedIn()) return 'failed';
  const N = await notifications();
  if (!N) return 'unsupported';
  try {
    if (Platform.OS === 'android') {
      // Must exist before asking on Android 13+; the backend sends to channel "default".
      await N.setNotificationChannelAsync('default', { name: 'New episodes', importance: N.AndroidImportance.DEFAULT });
    }
    let perm = await N.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain && opts.ask) perm = await N.requestPermissionsAsync();
    if (!perm.granted) return 'denied';
    // The native FCM token (the backend talks to FCM directly, not through Expo's push service).
    const { data } = await N.getDevicePushTokenAsync();
    if (typeof data !== 'string' || !data) return 'failed';
    await apiSend('POST', '/me/fcm-token', { token: data });
    await AsyncStorage.setItem(TOKEN_KEY, data);
    return 'registered';
  } catch (err) {
    // Typically: no google-services.json in this build (Firebase isn't set up yet).
    if (__DEV__) console.log('[push] registration failed:', (err as Error).message);
    return 'failed';
  }
}

/** Removes this device from the account. Call before signing out (needs the session). */
export async function unregisterPush() {
  const token = await AsyncStorage.getItem(TOKEN_KEY);
  if (!token) return;
  await AsyncStorage.removeItem(TOKEN_KEY);
  if (isSignedIn()) await apiSend('DELETE', '/me/fcm-token', { token }).catch(() => undefined);
}

/** Forgets this device's token locally (the server already dropped it, e.g. with a deleted account). */
export async function forgetPushToken() {
  await AsyncStorage.removeItem(TOKEN_KEY).catch(() => undefined);
}

/** Keeps the server's copy current when FCM rotates the token. */
export function watchPushToken() {
  void notifications().then((N) => {
    N?.addPushTokenListener(() => {
      if (isSignedIn()) void registerPush({ ask: false });
    });
  });
}

const urlOf = (r: { notification: { request: { content: { data?: Record<string, unknown> | null } } } } | null) => {
  const url = r?.notification.request.content.data?.url;
  return typeof url === 'string' ? url : null;
};

/** The link of the notification that launched the app, if any (for the navigation linking config). */
export async function initialPushUrl(): Promise<string | null> {
  const N = await notifications();
  return N ? urlOf(N.getLastNotificationResponse()) : null;
}

/** Calls `listener` with the link of each notification the reader taps. Returns an unsubscribe function. */
export function subscribePushTaps(listener: (url: string) => void): () => void {
  let remove: (() => void) | null = null;
  let cancelled = false;
  void notifications().then((N) => {
    if (!N || cancelled) return;
    const sub = N.addNotificationResponseReceivedListener((r) => {
      const url = urlOf(r);
      if (url) listener(url);
    });
    remove = () => sub.remove();
  });
  return () => {
    cancelled = true;
    remove?.();
  };
}
