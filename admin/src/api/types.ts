// Mirrors the backend serializers (backend/src/utils/serializers.ts).

export type SeriesStatus = 'ongoing' | 'completed' | 'hiatus';
export type ReadingMode = 'vertical' | 'horizontal';
export type ReadingDirection = 'ltr' | 'rtl';
export type ProcessingStatus = 'uploaded' | 'processing' | 'ready' | 'failed';
export type PublishStatus = 'draft' | 'scheduled' | 'published';
export type AccessType = 'free' | 'premium' | 'coins';
export type ContentType = 'comic' | 'video';
export type VideoSource = 'r2' | 'youtube';

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  message: string;
  pagination?: { page: number; limit: number; total: number };
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  avatarUrl: string | null;
}

export interface Series {
  id: string;
  title: string;
  slug: string;
  description: string;
  coverUrl: string | null;
  bannerUrl: string | null;
  genres: string[];
  status: SeriesStatus;
  readingMode: ReadingMode;
  readingDirection: ReadingDirection;
  isFeatured: boolean;
  isPublished: boolean;
  /** 18+: only adults who turned on "Show mature content" see it in the app. */
  isMature: boolean;
  episodeCount: number;
  /** Maintained by the server from published episodes (read-only). */
  hasComics: boolean;
  hasVideos: boolean;
  storageBytes: number;
  totalReads: number;
  createdAt: string;
  updatedAt: string;
}

export type SeriesInput = Pick<
  Series,
  | 'title'
  | 'description'
  | 'genres'
  | 'status'
  | 'readingMode'
  | 'readingDirection'
  | 'isFeatured'
  | 'isPublished'
  | 'isMature'
>;

export interface Episode {
  id: string;
  seriesId: string;
  contentType: ContentType;
  number: number;
  title: string;
  thumbnailUrl: string | null;
  pageCount: number;
  video: { source: VideoSource; durationSec: number; width: number; height: number; sizeBytes: number } | null;
  storageBytes: number;
  processingStatus: ProcessingStatus | null;
  errorMessage: string | null;
  publishStatus: PublishStatus;
  /** Set while scheduled: the scheduler publishes the episode at this time. */
  publishAt: string | null;
  publishedAt: string | null;
  accessType: AccessType;
  reads: number;
  createdAt: string;
  updatedAt: string;
}

export interface Page {
  number: number;
  width: number;
  height: number;
  url: string;
  thumbUrl: string;
  cacheKey: string;
}

export type Playback =
  | { source: 'r2'; streamUrl: string; durationSec: number }
  | { source: 'youtube'; youtubeId: string | null; durationSec: number };

export interface EpisodeWithPages extends Episode {
  pagesVersion: number;
  pages: Page[];
  playback: Playback | null;
}

export interface AdminConfig {
  directUploads: boolean;
  serverPdfProcessing: boolean;
  budgetGb: number;
  uploadPartSizeMb: number;
}

export interface StorageUsage {
  usedBytes: number;
  budgetBytes: number;
  budgetGb: number;
  percent: number;
  level: 'ok' | 'warning' | 'critical';
  thresholds: { warningPercent: number; criticalPercent: number };
  breakdown: {
    comics: { bytes: number; episodes: number };
    videos: { bytes: number; episodes: number; youtubeEpisodes: number };
    images: { bytes: number };
  };
}

export interface PresignedFile {
  role: string;
  key: string;
  url: string;
  headers: Record<string, string>;
}

export interface EpisodeInput {
  contentType?: ContentType;
  number?: number;
  title: string;
  accessType: AccessType;
  /** Future ISO date → scheduled; null → back to draft. Not for published episodes. */
  publishAt?: string | null;
}

// ── Phase 3: analytics, moderation, notifications ─────────────────────
export interface DailyStat {
  date: string; // YYYY-MM-DD (UTC)
  reads: number;
  newUsers: number;
  activeUsers: number;
  comments: number;
  likes: number;
}

interface EpisodeRef {
  id: string;
  seriesTitle: string;
  number: number;
  title: string;
  contentType: ContentType;
}

export interface Stats {
  totals: {
    users: number;
    newUsers7d: number;
    activeUsers7d: number;
    series: number;
    comicEpisodes: number;
    videoEpisodes: number;
    reads: number;
    likes: number;
    comments: number;
    openReports: number;
    scheduled: number;
  };
  daily: DailyStat[];
  topSeries: { id: string; title: string; reads: number; ratingAvg: number; ratingCount: number }[];
  topEpisodes: (EpisodeRef & { reads: number; likes: number; comments: number })[];
  topRated: (EpisodeRef & { ratingAvg: number; ratingCount: number })[];
}

export interface AdminComment {
  id: string;
  episodeId: string;
  parentId: string | null;
  text: string;
  user: { id: string; name: string } | null;
  replyCount: number;
  createdAt: string;
  isHidden: boolean;
  reportCount: number;
  seriesId: string;
  seriesTitle: string;
  episode: { number: number; title: string; contentType: ContentType } | null;
}

export type ReportReason = 'spam' | 'abuse' | 'spoiler' | 'other';

export interface ReportGroup {
  comment: AdminComment & { authorBanned: boolean };
  reports: {
    id: string;
    reason: ReportReason;
    note: string | null;
    reporter: string;
    createdAt: string;
    action: string | null;
  }[];
}

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: User['role'];
  isBanned: boolean;
  /** YYYY-MM-DD; null for older accounts that haven't added it. */
  dateOfBirth: string | null;
  age: number | null;
  showMature: boolean;
  createdAt: string;
  lastActiveAt: string | null;
  comments: number;
}

export interface AdminNotification {
  id: string;
  type: 'new_episode' | 'new_series' | 'broadcast';
  title: string;
  body: string;
  seriesId: string | null;
  episodeId: string | null;
  url: string;
  createdAt: string;
  sentCount?: number;
  failedCount?: number;
}

export interface Paged<T> {
  data: T[];
  pagination: { page: number; limit: number; total: number };
}

// ── Phase 4: static pages ──────────────────────────────────────────────
export type PageKey = 'about' | 'terms' | 'privacy' | 'contact';

export interface StaticPage {
  key: PageKey;
  title: string;
  /** Simple formatting: # headings, - lists, **bold**; links and emails become clickable. */
  body: string;
  /** Contact page only: where "Send feedback" in the app writes to. */
  contactEmail: string | null;
  /** null = never edited (built-in default text). */
  updatedAt: string | null;
}
