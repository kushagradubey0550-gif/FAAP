/**
 * Sign-in / sign-up / sign-out and keeping the device in sync with the account:
 * progress (newest write wins per episode), favorites and settings.
 *
 * - Every progress change while signed in is sent (debounced) with PUT /progress/:episodeId.
 * - A full sync (POST /progress/sync + /favorites/sync) runs on sign-in, at app start and whenever
 *   the app returns to the foreground; it also re-sends anything a failed live save missed.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { QueryClient } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { apiGet, apiSend } from '../api/client';
import type { ServerProgressItem, Session, User } from '../api/types';
import { useAuth } from '../store/auth';
import { forgetPushToken, registerPush, unregisterPush, watchPushToken } from './push';
import { checkBadges, flushStreak, initStreak, noteReading } from './streak';
import { useAppState } from '../store/appState';
import { useFavorites } from '../store/favorites';
import { useProgress, type ProgressEntry } from '../store/progress';
import { currentSettings, useSettings, type Settings } from '../store/settings';

const SYNC_STATE_KEY = 'sync-state';
const PUSH_DEBOUNCE_MS = 2000;

interface SyncState {
  /** Device time when local entries were last sent (entries changed after this are re-sent). */
  pushedAt: number;
  /** Server time of the last pull (only newer server entries are fetched). */
  since?: string;
}

const signedIn = () => !!useAuth.getState().refreshToken;

async function readSyncState(): Promise<SyncState> {
  const raw = await AsyncStorage.getItem(SYNC_STATE_KEY);
  return raw ? (JSON.parse(raw) as SyncState) : { pushedAt: 0 };
}
const writeSyncState = (s: SyncState) => AsyncStorage.setItem(SYNC_STATE_KEY, JSON.stringify(s));

function toServer(e: ProgressEntry) {
  return e.contentType === 'video'
    ? { lastPositionSec: e.lastPositionSec ?? 0, durationSec: e.durationSec, completed: e.completed }
    : { lastPage: e.lastPage ?? 0, totalPages: e.totalPages, completed: e.completed };
}

// ── Live progress pushes ─────────────────────────────────────────────
const pending = new Map<string, ReturnType<typeof setTimeout>>();
/** Set while applying server data, so it isn't echoed back. */
let applyingServer = false;

function schedulePush(episodeId: string) {
  clearTimeout(pending.get(episodeId));
  pending.set(
    episodeId,
    setTimeout(() => {
      pending.delete(episodeId);
      const entry = useProgress.getState().entries[episodeId];
      if (!entry || !signedIn()) return;
      // A failure is fine: the next full sync re-sends entries newer than `pushedAt`.
      apiSend('PUT', `/progress/${episodeId}`, toServer(entry))
        .then(() => entry.completed && checkBadges()) // finishing an episode can earn a badge
        .catch(() => undefined);
    }, PUSH_DEBOUNCE_MS),
  );
}

/** Flushes debounced pushes now (e.g. before the app goes to the background). */
function flushPushes() {
  for (const [episodeId, timer] of pending) {
    clearTimeout(timer);
    pending.delete(episodeId);
    const entry = useProgress.getState().entries[episodeId];
    if (entry && signedIn()) apiSend('PUT', `/progress/${episodeId}`, toServer(entry)).catch(() => undefined);
  }
}

// ── Full sync ────────────────────────────────────────────────────────
let syncing: Promise<void> | null = null;

export function syncNow(): Promise<void> {
  if (!signedIn()) return Promise.resolve();
  syncing ??= (async () => {
    const state = await readSyncState();
    const startedAt = Date.now();
    const items = Object.values(useProgress.getState().entries)
      .filter((e) => e.updatedAt > state.pushedAt)
      .map((e) => ({ episodeId: e.episodeId, updatedAt: e.updatedAt, ...toServer(e) }));

    const progress = await apiSend<{ items: ServerProgressItem[]; serverTime: string }>('POST', '/progress/sync', {
      items: items.slice(0, 500),
      since: state.since,
    });
    applyingServer = true;
    try {
      useProgress.getState().mergeServer(progress.items);
    } finally {
      applyingServer = false;
    }
    await writeSyncState({ pushedAt: startedAt, since: progress.serverTime });
    if (items.some((i) => i.completed)) checkBadges();

    const favorites = await apiSend<{ seriesIds: string[] }>('POST', '/favorites/sync', {
      seriesIds: useFavorites.getState().ids,
    });
    useFavorites.getState().replace(favorites.seriesIds);
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

/** Wires up live pushes and foreground syncs. Call once at app start. */
export function startAccountSync(queryClient: QueryClient) {
  initStreak(queryClient);
  useProgress.subscribe((state, prev) => {
    if (applyingServer || !signedIn() || state.entries === prev.entries) return;
    for (const [id, entry] of Object.entries(state.entries)) {
      if (prev.entries[id] !== entry) {
        schedulePush(id);
        noteReading(id); // counts today for the streak (once a day)
      }
    }
  });
  AppState.addEventListener('change', (s) => {
    if (s === 'active') {
      void syncNow().catch(() => undefined);
      void flushStreak();
    } else flushPushes();
  });
  watchPushToken();
  // After stores load from disk: sync once, refresh the profile/settings, re-register for push
  // (without asking again: the prompt only comes at sign-in or from Settings).
  const ready = () => {
    if (!signedIn()) return;
    void syncNow().catch(() => undefined);
    void flushStreak();
    void refreshProfile();
    void registerPush({ ask: false });
    void queryClient.invalidateQueries();
  };
  if (useAuth.persist.hasHydrated()) ready();
  else useAuth.persist.onFinishHydration(ready);
}

// ── Session actions ──────────────────────────────────────────────────
function applyServerSettings(user: User) {
  useSettings.getState().update(user.settings);
}

async function startSession(session: Session, queryClient: QueryClient, opts: { pushSettings: boolean }) {
  useAuth.getState().setSession(session);
  await writeSyncState({ pushedAt: 0 }); // first sync sends everything this device has
  if (opts.pushSettings) {
    // New account: keep the settings chosen as a guest.
    const user = await apiSend<User>('PATCH', '/me', { settings: currentSettings() }).catch(() => null);
    if (user) useAuth.getState().setUser(user);
  } else {
    applyServerSettings(session.user);
  }
  await syncNow().catch(() => undefined);
  await queryClient.invalidateQueries();
  void flushStreak();
  // Ask for notification permission once signed in (dev/release builds only; no-op in Expo Go).
  void registerPush();
}

export async function signIn(email: string, password: string, queryClient: QueryClient) {
  const session = await apiSend<Session>('POST', '/auth/login', { email, password });
  await startSession(session, queryClient, { pushSettings: false });
}

export async function register(
  input: { name: string; email: string; password: string; dateOfBirth: string },
  queryClient: QueryClient,
) {
  const session = await apiSend<Session>('POST', '/auth/register', input);
  await startSession(session, queryClient, { pushSettings: true });
}

export async function requestResetCode(email: string) {
  await apiSend('POST', '/auth/forgot-password', { email });
}

export async function resetPassword(email: string, code: string, password: string, queryClient: QueryClient) {
  const session = await apiSend<Session>('POST', '/auth/reset-password', { email, code, password });
  await startSession(session, queryClient, { pushSettings: false });
}

/** Signs out and removes this account's progress and favorites from the device (settings stay). */
export async function signOut(queryClient: QueryClient) {
  flushPushes();
  await unregisterPush(); // this device stops getting the account's notifications
  const refreshToken = useAuth.getState().refreshToken;
  if (refreshToken) await apiSend('POST', '/auth/logout', { refreshToken }).catch(() => undefined);
  await clearAccountData(queryClient);
}

/** Removes the account's data from this device (settings and downloads stay). */
async function clearAccountData(queryClient: QueryClient) {
  useAuth.getState().clear();
  useProgress.getState().clear();
  useFavorites.getState().clear();
  useAppState.getState().resetAccountState();
  await AsyncStorage.removeItem(SYNC_STATE_KEY);
  queryClient.clear();
}

/**
 * Deletes the account on the server (needs the password), then removes its data from this device.
 * The server drops this device's push token with the account.
 */
export async function deleteAccount(password: string, queryClient: QueryClient) {
  for (const timer of pending.values()) clearTimeout(timer);
  pending.clear();
  await apiSend('DELETE', '/me', { password });
  await forgetPushToken();
  await clearAccountData(queryClient);
}

/** Reloads the profile (name, settings) from the server. */
export async function refreshProfile() {
  const user = await apiGet<User>('/me')
    .then((r) => r.data)
    .catch(() => null);
  if (user && signedIn()) {
    useAuth.getState().setUser(user);
    applyServerSettings(user);
  }
}

/** Changes settings on the device, and on the account when signed in. */
export function updateSettings(patch: Partial<Settings>) {
  useSettings.getState().update(patch);
  if (signedIn()) {
    apiSend<User>('PATCH', '/me', { settings: patch })
      .then((u) => useAuth.getState().setUser(u))
      .catch(() => undefined);
  }
}

/**
 * Saves the date of birth for an account that doesn't have one yet. It can't be changed afterwards
 * (the server refuses; an admin can correct mistakes).
 */
export async function addDateOfBirth(dateOfBirth: string) {
  const user = await apiSend<User>('PATCH', '/me', { dateOfBirth });
  useAuth.getState().setUser(user);
  return user;
}

/**
 * "Show mature content" (account setting; the server decides what it sends). Refetches everything so
 * mature series appear or disappear at once; turning it off also blurs revealed covers again.
 */
export async function setShowMature(on: boolean, queryClient: QueryClient) {
  const user = await apiSend<User>('PATCH', '/me', { settings: { showMature: on } });
  useAuth.getState().setUser(user);
  if (!on) useAppState.getState().clearRevealedMature();
  await queryClient.invalidateQueries();
  return user;
}

export async function updateName(name: string) {
  const user = await apiSend<User>('PATCH', '/me', { name });
  useAuth.getState().setUser(user);
}

/** Toggles a favorite (optimistic); reverts if the server refuses. */
export async function setFavorite(seriesId: string, on: boolean) {
  useFavorites.getState().setFavorite(seriesId, on);
  if (!signedIn()) return;
  try {
    await apiSend(on ? 'POST' : 'DELETE', `/favorites/${seriesId}`);
  } catch (err) {
    useFavorites.getState().setFavorite(seriesId, !on);
    throw err;
  }
}
