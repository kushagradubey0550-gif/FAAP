import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import { API_URL } from '../config';
import { useAuth } from '../store/auth';
import type { ApiEnvelope, User } from './types';

export const http = axios.create({ baseURL: API_URL });

http.interceptors.request.use((config) => {
  const token = useAuth.getState().accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// One shared refresh request, so parallel 401s don't each rotate the refresh token.
let refreshing: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const { refreshToken, setSession, clear } = useAuth.getState();
  if (!refreshToken) return null;
  try {
    const res = await axios.post<ApiEnvelope<{ user: User; accessToken: string; refreshToken: string }>>(
      `${API_URL}/auth/refresh`,
      { refreshToken },
    );
    setSession(res.data.data);
    return res.data.data.accessToken;
  } catch {
    clear();
    return null;
  }
}

http.interceptors.response.use(undefined, async (error: AxiosError) => {
  const original = error.config as (AxiosRequestConfig & { _retried?: boolean }) | undefined;
  if (error.response?.status === 401 && original && !original._retried && !original.url?.includes('/auth/')) {
    original._retried = true;
    refreshing ??= refreshAccessToken().finally(() => (refreshing = null));
    const token = await refreshing;
    if (token) {
      original.headers = { ...original.headers, Authorization: `Bearer ${token}` };
      return http(original);
    }
  }
  return Promise.reject(error);
});

/** Human-readable message from an API error. */
export function errorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const body = err.response?.data as { message?: string; details?: { path: string; message: string }[] } | undefined;
    if (body?.details?.length)
      return `${body.message}: ${body.details.map((d) => `${d.path} ${d.message}`).join(', ')}`;
    return body?.message ?? err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export async function unwrap<T>(p: Promise<{ data: ApiEnvelope<T> }>): Promise<T> {
  return (await p).data.data;
}
