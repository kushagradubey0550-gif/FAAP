/** When the reader last opened the inbox on this device (guests' unread count is computed from it). */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

interface InboxState {
  seenAt: number;
  markSeen: () => void;
}

export const useInboxSeen = create<InboxState>()(
  persist(
    (set) => ({
      seenAt: 0,
      markSeen: () => set({ seenAt: Date.now() }),
    }),
    { name: 'inbox-seen', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
