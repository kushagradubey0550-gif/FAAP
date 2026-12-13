// Mirrors backend/src/utils/serializers.ts

export type ReadingMode = 'vertical' | 'horizontal';
export type ReadingDirection = 'ltr' | 'rtl';
export type SeriesStatus = 'ongoing' | 'completed' | 'hiatus';
export type ContentType = 'comic' | 'video';

export interface Pagination {
  page: number;
  limit: number;
  total: number;
}

export interface Envelope<T> {
  success: boolean;
  data: T;
  message: string;
  pagination?: Pagination;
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
  /** 18+ series (only sent to readers allowed to see it). Covers are blurred until the reader confirms. */
  isMature?: boolean;
  episodeCount: number;
  totalReads: number;
  ratingAvg: number;
  ratingCount: number;
  /** Set by the server when a published comic / video episode exists. */
  hasComics: boolean;
  hasVideos: boolean;
  isFavorite?: boolean;
}

export interface EpisodeSummary {
  id: string;
  seriesId: string;
  number: number;
  title: string;
  contentType: ContentType;
  thumbnailUrl: string | null;
  video: { source: 'r2' | 'youtube'; durationSec: number; width: number; height: number; sizeBytes?: number } | null;
  pageCount: number;
  /** Offline download size in bytes; null when it can't be downloaded (YouTube videos). */
  downloadBytes: number | null;
  publishedAt: string | null;
  reads: number;
  likes: number;
}

export interface Page {
  number: number;
  width: number;
  height: number;
  url: string;
  thumbUrl: string;
  /** Stable across re-signed URLs; changes when the PDF is reprocessed. */
  cacheKey: string;
}

export interface EpisodeDetail extends EpisodeSummary {
  pagesVersion: number;
  pages: Page[];
  series: {
    id: string;
    title: string;
    readingMode: ReadingMode;
    readingDirection: ReadingDirection;
    isMature?: boolean;
  };
  /** Video episodes: how to play it (signed stream URL or YouTube id). Null for comics. */
  playback:
    | { source: 'r2'; streamUrl: string; durationSec: number }
    | { source: 'youtube'; youtubeId: string | null; durationSec: number }
    | null;
  prevEpisodeId: string | null;
  nextEpisodeId: string | null;
  /** Saved page / position of the signed-in reader (null for guests or never opened). */
  progress: EpisodeProgress | null;
  /** Likes, ratings and comment count (with the reader's own like/rating when signed in). */
  engagement?: Engagement;
}

export interface Engagement {
  likes: number;
  liked: boolean;
  ratingAvg: number;
  ratingCount: number;
  myRating: number | null;
  commentCount: number;
}

export interface AppConfig {
  appName: string;
  readerScreenshotBlock: boolean;
  monetizationEnabled: boolean;
}

export interface HomeEpisode extends EpisodeSummary {
  series: { id: string; title: string; slug: string; coverUrl: string | null; isMature?: boolean };
}

export interface HomeData {
  featured: Series[];
  latestComics: HomeEpisode[];
  latestVideos: HomeEpisode[];
  popular: Series[];
  genres: { genre: string; series: Series[] }[];
}

export interface UserSettings {
  theme: 'dark' | 'light' | 'system';
  readingMode: ReadingMode | null;
  readingDirection: ReadingDirection | null;
  autoplayNext: boolean;
  dataSaver: boolean;
  /** Account-only: show 18+ series (takes effect only for adults). */
  showMature?: boolean;
  notifications: NotificationSettings;
}

export interface NotificationSettings {
  /** New episodes of favorited series. */
  newEpisodes: boolean;
  /** New series announcements. */
  newSeries: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: 'user' | 'admin';
  /** YYYY-MM-DD; null for older accounts that haven't added it yet (can be added once). */
  dateOfBirth: string | null;
  isAdult: boolean;
  /** Whether the server sends mature (18+) series to this account right now. */
  canSeeMature: boolean;
  settings: UserSettings;
  streak: Streak;
  createdAt: string;
}

export interface Streak {
  current: number;
  longest: number;
  /** The reader's local date (YYYY-MM-DD) of the last day with reading. */
  lastReadDate: string | null;
}

export interface Badge {
  key: string;
  title: string;
  description: string;
  target: number;
  /** Progress towards the target (capped at it). */
  current: number;
  earned: boolean;
  earnedAt: string | null;
}

export interface BadgesData {
  streak: Streak;
  stats: { episodesCompleted: number; seriesCompleted: number; comments: number; ratings: number };
  badges: Badge[];
}

export type PageKey = 'about' | 'terms' | 'privacy' | 'contact';

export interface StaticPage {
  key: PageKey;
  title: string;
  /** Simple text format, see utils/simpleText.ts. */
  body: string;
  contactEmail: string | null;
  updatedAt: string | null;
}

export interface Session {
  user: User;
  accessToken: string;
  refreshToken: string;
}

/** Server progress for one episode (GET /episodes/:id → progress, for the signed-in reader). */
export interface EpisodeProgress {
  lastPage: number | null;
  totalPages: number | null;
  lastPositionSec: number | null;
  durationSec: number | null;
  completed: boolean;
  updatedAt: string;
}

/** A row of POST /progress/sync, /progress/continue and /history. */
export interface ServerProgressItem extends EpisodeProgress {
  episodeId: string;
  seriesId: string;
  seriesTitle: string;
  seriesCoverUrl: string | null;
  seriesIsMature?: boolean;
  contentType: ContentType;
  number: number;
  title: string;
  thumbnailUrl: string | null;
}

export interface Genre {
  genre: string;
  count: number;
}

// ── Phase 3: comments, notifications ─────────────────────────────────
export interface Comment {
  id: string;
  episodeId: string;
  parentId: string | null;
  text: string;
  user: { id: string; name: string } | null;
  /** "Comment deleted" placeholder: its author deleted their account, but others replied. */
  deleted: boolean;
  replyCount: number;
  createdAt: string;
  isMine: boolean;
  canDelete: boolean;
}

export type ReportReason = 'spam' | 'abuse' | 'spoiler' | 'other';

export interface InboxItem {
  id: string;
  type: 'new_episode' | 'new_series' | 'broadcast';
  title: string;
  body: string;
  seriesId: string | null;
  episodeId: string | null;
  contentType: ContentType | null;
  imageUrl: string | null;
  /** The image is a mature series' cover. */
  isMature?: boolean;
  /** fap://read/<id>, fap://watch/<id>, fap://series/<id> or fap://home */
  url: string;
  createdAt: string;
  read: boolean;
}

export interface BlockedUser {
  id: string;
  name: string;
}
