/**
 * Signed-in session. Tokens live in the OS keystore (expo-secure-store), never in AsyncStorage.
 * Guests have no session and can still read and watch everything.
 */
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { Session, User } from '../api/types';

const secureStorage: StateStorage = {
  getItem: (name) => SecureStore.getItemAsync(name),
  setItem: (name, value) => SecureStore.setItemAsync(name, value),
  removeItem: (name) => SecureStore.deleteItemAsync(name),
};

interface AuthState {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  setSession: (s: Session) => void;
  setTokens: (accessToken: string, refreshToken: string) => void;
  setUser: (u: User) => void;
  clear: () => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      accessToken: null,
      refreshToken: null,
      setSession: ({ user, accessToken, refreshToken }) => set({ user, accessToken, refreshToken }),
      setTokens: (accessToken, refreshToken) => set({ accessToken, refreshToken }),
      setUser: (user) => set({ user }),
      clear: () => set({ user: null, accessToken: null, refreshToken: null }),
    }),
    // Key names may only contain [A-Za-z0-9._-] for SecureStore.
    { name: 'fap.session', storage: createJSONStorage(() => secureStorage) },
  ),
);

export const isSignedIn = () => !!useAuth.getState().refreshToken;

/** Whether the server currently sends mature (18+) series to this account (never for guests). */
export const useCanSeeMature = () => useAuth((s) => !!s.refreshToken && !!s.user?.canSeeMature);
