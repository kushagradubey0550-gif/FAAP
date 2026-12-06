/**
 * Push delivery through Firebase Cloud Messaging (HTTP v1, via firebase-admin).
 *
 * FCM_SERVICE_ACCOUNT_JSON holds the service-account JSON itself or a path to the file. Without it,
 * nothing is sent: development logs what would be sent, tests collect messages in `testPushOutbox`.
 */
import fs from 'node:fs';
import { env } from '../config/env';
import { User } from '../models/User';

export interface PushMessage {
  title: string;
  body: string;
  /** String values only (FCM data payload). Used by the app to open the right screen. */
  data: Record<string, string>;
}

export interface PushResult {
  sent: number;
  failed: number;
}

export const testPushOutbox: { tokens: string[]; message: PushMessage }[] = [];

/** FCM accepts up to 500 tokens per multicast call. */
const BATCH = 500;
const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

type Messaging = import('firebase-admin/messaging').Messaging;
let messaging: Promise<Messaging | null> | null = null;

function loadCredentials(): object | null {
  const raw = env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  const json = raw.startsWith('{') ? raw : fs.readFileSync(raw, 'utf8');
  return JSON.parse(json) as object;
}

function getMessaging(): Promise<Messaging | null> {
  messaging ??= (async () => {
    const credentials = loadCredentials();
    if (!credentials) return null;
    // Loaded lazily: firebase-admin is only needed when push is configured.
    const { initializeApp, cert, getApps } = await import('firebase-admin/app');
    const { getMessaging: get } = await import('firebase-admin/messaging');
    const app = getApps()[0] ?? initializeApp({ credential: cert(credentials) });
    return get(app);
  })().catch((err) => {
    console.error('[push] FCM is misconfigured (check FCM_SERVICE_ACCOUNT_JSON):', err);
    return null;
  });
  return messaging;
}

export const pushConfigured = () => !!env.FCM_SERVICE_ACCOUNT_JSON;

/** Sends to the given device tokens and removes tokens FCM reports as dead. */
export async function sendPush(tokens: string[], message: PushMessage): Promise<PushResult> {
  const unique = [...new Set(tokens)].filter(Boolean);
  if (!unique.length) return { sent: 0, failed: 0 };

  if (env.isTest) {
    testPushOutbox.push({ tokens: unique, message });
    return { sent: unique.length, failed: 0 };
  }
  const fcm = await getMessaging();
  if (!fcm) {
    if (!env.isProd) {
      console.log(`[push] not configured: would send "${message.title}" to ${unique.length} device(s)`);
    }
    return { sent: 0, failed: 0 };
  }

  let sent = 0;
  let failed = 0;
  const dead: string[] = [];
  for (let i = 0; i < unique.length; i += BATCH) {
    const batch = unique.slice(i, i + BATCH);
    const res = await fcm.sendEachForMulticast({
      tokens: batch,
      notification: { title: message.title, body: message.body },
      data: message.data,
      android: { priority: 'high', notification: { channelId: 'default' } },
    });
    sent += res.successCount;
    failed += res.failureCount;
    res.responses.forEach((r, j) => {
      if (!r.success && r.error && INVALID_TOKEN_CODES.has(r.error.code)) dead.push(batch[j]);
    });
  }
  if (dead.length) await User.updateMany({ fcmTokens: { $in: dead } }, { $pull: { fcmTokens: { $in: dead } } });
  return { sent, failed };
}
