import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export const PROCESSING_STATUSES = ['uploaded', 'processing', 'ready', 'failed'] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];
export const PUBLISH_STATUSES = ['draft', 'scheduled', 'published'] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];
export const ACCESS_TYPES = ['free', 'premium', 'coins'] as const;
export type AccessType = (typeof ACCESS_TYPES)[number];
export const CONTENT_TYPES = ['comic', 'video'] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];
export const VIDEO_SOURCES = ['r2', 'youtube'] as const;
export type VideoSource = (typeof VIDEO_SOURCES)[number];

export interface IVideo {
  source: VideoSource;
  /** Storage key (private, served via signed URL) when source = r2. */
  key?: string;
  /** YouTube video id (11 chars) when source = youtube. Played only via the official embed player. */
  youtubeId?: string;
  durationSec: number;
  /** Size of the stored file (0 for YouTube). */
  sizeBytes: number;
  width: number;
  height: number;
}

export interface IPage {
  number: number;
  /** Storage key of the full-size WebP (protected; served via signed URL). */
  key: string;
  /** Storage key of the small thumbnail WebP. */
  thumbKey: string;
  width: number;
  height: number;
  /** Stored sizes reported by the uploader, so the API never has to ask storage (B2 Class B). */
  bytes?: number;
  thumbBytes?: number;
}

export interface IEpisode {
  seriesId: Types.ObjectId;
  /** Comics and videos are separate numbered lists within a series. */
  contentType: ContentType;
  number: number;
  title: string;
  /** Public storage key; exposed as thumbnailUrl. Auto-set from page 1 if the admin did not upload one. */
  thumbnailKey?: string;
  /** Size of thumbnailKey, when the uploader reported it. */
  thumbnailBytes?: number;
  /** True when thumbnailKey was generated from page 1 (so reprocessing may replace it). */
  thumbnailAuto: boolean;
  /** Comic pages (empty for video episodes). */
  pages: IPage[];
  /** Video metadata (only for contentType = video). */
  video?: IVideo;
  /** Total bytes this episode occupies in storage (pages + thumbs + thumbnail, or the video file). */
  storageBytes: number;
  /** Bytes of the full-size pages only: what a reader downloads for offline reading. */
  pagesBytes?: number;
  /** Bumped on every successful (re)processing — clients use it to bust image caches. */
  pagesVersion: number;
  /** Private storage key of the original PDF. Never exposed. */
  pdfKey?: string;
  processingStatus?: ProcessingStatus;
  errorMessage?: string;
  publishStatus: PublishStatus;
  publishAt?: Date;
  publishedAt?: Date;
  accessType: AccessType;
  reads: number;
  likes: number;
  ratingAvg: number;
  ratingCount: number;
  /** Visible comments + replies. */
  commentCount: number;
  /** Set when readers were notified about this episode (never notify twice). */
  notifiedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const pageSchema = new Schema<IPage>(
  {
    number: { type: Number, required: true },
    key: { type: String, required: true },
    thumbKey: { type: String, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    bytes: { type: Number, min: 0 },
    thumbBytes: { type: Number, min: 0 },
  },
  { _id: false },
);

const videoSchema = new Schema<IVideo>(
  {
    source: { type: String, enum: VIDEO_SOURCES, required: true },
    key: String,
    youtubeId: { type: String, match: /^[A-Za-z0-9_-]{11}$/ },
    durationSec: { type: Number, default: 0, min: 0 },
    sizeBytes: { type: Number, default: 0, min: 0 },
    width: { type: Number, default: 0 },
    height: { type: Number, default: 0 },
  },
  { _id: false },
);

const episodeSchema = new Schema<IEpisode>(
  {
    seriesId: { type: Schema.Types.ObjectId, ref: 'Series', required: true },
    contentType: { type: String, enum: CONTENT_TYPES, default: 'comic', required: true },
    number: { type: Number, required: true, min: 0 },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    thumbnailKey: String,
    thumbnailBytes: { type: Number, min: 0 },
    thumbnailAuto: { type: Boolean, default: false },
    pages: { type: [pageSchema], default: [] },
    video: { type: videoSchema, default: undefined },
    storageBytes: { type: Number, default: 0, min: 0 },
    // No default, so the startup migration can fill it in for older episodes.
    pagesBytes: { type: Number, min: 0 },
    pagesVersion: { type: Number, default: 0 },
    pdfKey: { type: String, select: false },
    // No default: an episode without a PDF has no processing status yet.
    processingStatus: { type: String, enum: PROCESSING_STATUSES },
    errorMessage: String,
    publishStatus: { type: String, enum: PUBLISH_STATUSES, default: 'draft' },
    publishAt: Date,
    publishedAt: Date,
    accessType: { type: String, enum: ACCESS_TYPES, default: 'free' },
    reads: { type: Number, default: 0 },
    likes: { type: Number, default: 0 },
    ratingAvg: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
    commentCount: { type: Number, default: 0 },
    notifiedAt: Date,
  },
  { timestamps: true },
);

// Due scheduled episodes (scheduler).
episodeSchema.index({ publishStatus: 1, publishAt: 1 });
// Comics and videos are numbered independently within a series.
episodeSchema.index({ seriesId: 1, contentType: 1, number: 1 }, { unique: true });
episodeSchema.index({ publishStatus: 1, contentType: 1, publishedAt: -1 });

export type EpisodeDoc = HydratedDocument<IEpisode>;
export const Episode = model<IEpisode>('Episode', episodeSchema);

/** What readers may see (published and processed). Admins can also preview drafts. */
export const VISIBLE_EPISODE = { publishStatus: 'published', processingStatus: 'ready' } as const;

/** Storage key layout, in one place. */
export const episodeKeys = {
  pdf: (id: string) => `private/episodes/${id}/source.pdf`,
  page: (id: string, n: number) => `episodes/${id}/pages/${n}.webp`,
  thumb: (id: string, n: number) => `episodes/${id}/thumbs/${n}.webp`,
  pagesPrefix: (id: string) => `episodes/${id}/`,
  video: (id: string) => `videos/${id}/video.mp4`,
  videoPrefix: (id: string) => `videos/${id}/`,
  privatePrefix: (id: string) => `private/episodes/${id}/`,
  publicPrefix: (id: string) => `public/episodes/${id}/`,
};
