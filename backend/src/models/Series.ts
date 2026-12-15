import { Schema, model, type HydratedDocument } from 'mongoose';
import { READING_DIRECTIONS, READING_MODES, type ReadingDirection, type ReadingMode } from './User';

export const SERIES_STATUSES = ['ongoing', 'completed', 'hiatus'] as const;
export type SeriesStatus = (typeof SERIES_STATUSES)[number];

export interface ISeries {
  title: string;
  slug: string;
  description: string;
  /** Storage keys (public/…). The API exposes them as coverUrl / bannerUrl. */
  coverKey?: string;
  bannerKey?: string;
  /** Stored sizes of coverKey / bannerKey, so usage needs no storage calls. */
  coverBytes?: number;
  bannerBytes?: number;
  genres: string[];
  status: SeriesStatus;
  /** Default reader mode/direction for this series (content is mixed: webtoon, manga, western). */
  readingMode: ReadingMode;
  readingDirection: ReadingDirection;
  isFeatured: boolean;
  isPublished: boolean;
  /** 18+ series: hidden from guests, under-18s and readers without "Show mature content" (services/matureContent.ts). */
  isMature: boolean;
  /** Number of *published* episodes (comics + videos), kept in sync by services/series.ts. */
  episodeCount: number;
  /** True when at least one published comic / video episode exists (maintained, not set by hand). */
  hasComics: boolean;
  hasVideos: boolean;
  /** Bytes used in storage by this series' own images (cover + banner). */
  storageBytes: number;
  totalReads: number;
  ratingAvg: number;
  ratingCount: number;
  /** Set when readers were told about this series ("new series" notification), once. */
  announcedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const seriesSchema = new Schema<ISeries>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    slug: { type: String, required: true, unique: true },
    description: { type: String, default: '', maxlength: 5000 },
    coverKey: String,
    bannerKey: String,
    coverBytes: { type: Number, min: 0 },
    bannerBytes: { type: Number, min: 0 },
    genres: { type: [String], default: [], index: true },
    status: { type: String, enum: SERIES_STATUSES, default: 'ongoing' },
    readingMode: { type: String, enum: READING_MODES, default: 'vertical' },
    readingDirection: { type: String, enum: READING_DIRECTIONS, default: 'ltr' },
    isFeatured: { type: Boolean, default: false },
    isPublished: { type: Boolean, default: false },
    isMature: { type: Boolean, default: false, index: true },
    episodeCount: { type: Number, default: 0 },
    hasComics: { type: Boolean, default: false },
    hasVideos: { type: Boolean, default: false },
    storageBytes: { type: Number, default: 0, min: 0 },
    totalReads: { type: Number, default: 0 },
    ratingAvg: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
    announcedAt: Date,
  },
  { timestamps: true },
);

seriesSchema.index({ isPublished: 1, updatedAt: -1 });
seriesSchema.index({ title: 'text', description: 'text' });

export type SeriesDoc = HydratedDocument<ISeries>;
export const Series = model<ISeries>('Series', seriesSchema);
