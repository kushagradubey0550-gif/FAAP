import { API_URL } from '../config';
import { useAuth } from '../store/auth';
import type { Envelope, Session } from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 15_000;

type Params = Record<string, string | number | undefined>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

function queryString(params?: Params) {
  if (!params) return '';
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return q ? `?${q}` : '';
}

async function rawFetch<T>(method: Method, url: string, body: unknown, token: string | null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0);
  } finally {
    clearTimeout(timer);
  }
  const json = (await res.json().catch(() => null)) as (Envelope<T> & { message?: string }) | null;
  return { res, json };
}

/** One refresh at a time; concurrent 401s wait for the same attempt. */
let refreshing: Promise<boolean> | null = null;

/** Rotates the refresh token. Returns false (and signs out locally) if the session is no longer valid. */
function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    const refreshToken = useAuth.getState().refreshToken;
    if (!refreshToken) return false;
    try {
      const { res, json } = await rawFetch<Session>('POST', `${API_URL}/auth/refresh`, { refreshToken }, null);
      if (res.ok && json?.success) {
        useAuth.getState().setSession(json.data);
        return true;
      }
      // 401/403: the session was revoked or expired → back to guest. Other errors: keep it and try later.
      if (res.status === 401 || res.status === 403) useAuth.getState().clear();
      return false;
    } catch {
      return false; // offline: keep the session
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/**
 * Calls the API with the session's access token (if any). An expired token is refreshed once and
 * the call retried; public endpoints fall back to guest if the session is gone.
 */
export async function api<T>(method: Method, path: string, opts: { params?: Params; body?: unknown } = {}) {
  const url = `${API_URL}${path}${queryString(opts.params)}`;
  let token = useAuth.getState().accessToken;
  let { res, json } = await rawFetch<T>(method, url, opts.body, token);

  if (res.status === 401 && token) {
    await refreshSession();
    token = useAuth.getState().accessToken;
    ({ res, json } = await rawFetch<T>(method, url, opts.body, token));
  }
  if (!res.ok || !json?.success) {
    throw new ApiError(json?.message || `Request failed (${res.status})`, res.status);
  }
  return json;
}

/** GET helper returning the full envelope (data + pagination). */
export function apiGet<T>(path: string, params?: Params): Promise<Envelope<T>> {
  return api<T>('GET', path, { params });
}

/** POST/PUT/PATCH/DELETE helper returning `data`. */
export async function apiSend<T>(method: Exclude<Method, 'GET'>, path: string, body?: unknown): Promise<T> {
  return (await api<T>(method, path, { body })).data;
}
