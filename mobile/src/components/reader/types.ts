import type { ReactNode } from 'react';
import type { Page, ReadingDirection } from '../../api/types';

/** Imperative API both reader modes expose to the Reader screen (used by the page slider). */
export interface ReaderHandle {
  scrollToPage: (index: number, animated?: boolean) => void;
}

export interface ReaderModeProps {
  pages: Page[];
  width: number;
  height: number;
  direction: ReadingDirection;
  initialPage: number;
  /** 0-based index of the page currently on screen. */
  onPageChange: (index: number) => void;
  /** True when the end-of-episode card is on screen. */
  onEndReached: (atEnd: boolean) => void;
  onToggleOverlay: () => void;
  onRetry: () => void;
  endCard: ReactNode;
}
