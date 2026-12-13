/**
 * Small device-only app state (never sent to the account): onboarding, streak reports waiting to
 * be sent, which badges the reader has already been told about, and which mature series' covers they
 * chose to show.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface PendingRead {
  episodeId: string;
  /** The phone's local date, YYYY-MM-DD. */
  localDate: string;
}

/** The server accepts dates up to 2 days back, so older reports are pointless. */
const MAX_PENDING = 3;

interface AppState {
  onboardingDone: boolean;
  /** Last local date the server counted for the streak. */
  reportedDay: string | null;
  pendingReads: PendingRead[];
  /** Earned badge keys already shown; null = not loaded yet for this account (first load is silent). */
  knownBadges: string[] | null;
  /** Mature series whose covers the reader confirmed ("Show it"); others stay blurred. */
  revealedMature: string[];
  finishOnboarding: () => void;
  addPendingRead: (p: PendingRead) => void;
  markReported: (localDate: string) => void;
  dropPendingRead: (localDate: string) => void;
  setKnownBadges: (keys: string[]) => void;
  revealMature: (seriesId: string) => void;
  /** Blurs every mature cover again (when "Show mature content" is turned off). */
  clearRevealedMature: () => void;
  /** On sign-out / account deletion. */
  resetAccountState: () => void;
}

export const useAppState = create<AppState>()(
  persist(
    (set) => ({
      onboardingDone: false,
      reportedDay: null,
      pendingReads: [],
      knownBadges: null,
      revealedMature: [],
      finishOnboarding: () => set({ onboardingDone: true }),
      addPendingRead: (p) => set((s) => ({ pendingReads: [...s.pendingReads, p].slice(-MAX_PENDING) })),
      markReported: (localDate) =>
        set((s) => ({
          reportedDay: s.reportedDay && s.reportedDay > localDate ? s.reportedDay : localDate,
          pendingReads: s.pendingReads.filter((p) => p.localDate !== localDate),
        })),
      dropPendingRead: (localDate) =>
        set((s) => ({ pendingReads: s.pendingReads.filter((p) => p.localDate !== localDate) })),
      setKnownBadges: (keys) => set({ knownBadges: keys }),
      revealMature: (id) =>
        set((s) => (s.revealedMature.includes(id) ? s : { revealedMature: [...s.revealedMature, id].slice(-500) })),
      clearRevealedMature: () => set({ revealedMature: [] }),
      resetAccountState: () => set({ reportedDay: null, pendingReads: [], knownBadges: null, revealedMature: [] }),
    }),
    {
      name: 'app-state',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({
        onboardingDone: s.onboardingDone,
        reportedDay: s.reportedDay,
        pendingReads: s.pendingReads,
        knownBadges: s.knownBadges,
        revealedMature: s.revealedMature,
      }),
    },
  ),
);
