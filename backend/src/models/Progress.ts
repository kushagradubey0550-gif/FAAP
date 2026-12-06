import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { CONTENT_TYPES, type ContentType } from './Episode';

/** Reading / watching progress per user and episode (device-synced, newest write wins). */
export interface IProgress {
  userId: Types.ObjectId;
  seriesId: Types.ObjectId;
  episodeId: Types.ObjectId;
  /** Copied from the episode so history can be filtered without a join. */
  contentType: ContentType;
  /** Comics: last page (0-based) and page count. */
  lastPage?: number;
  totalPages?: number;
  /** Videos: playback position and duration in seconds. */
  lastPositionSec?: number;
  durationSec?: number;
  completed: boolean;
  updatedAt: Date;
}

const progressSchema = new Schema<IProgress>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    seriesId: { type: Schema.Types.ObjectId, ref: 'Series', required: true },
    episodeId: { type: Schema.Types.ObjectId, ref: 'Episode', required: true },
    contentType: { type: String, enum: CONTENT_TYPES, default: 'comic' },
    lastPage: { type: Number, min: 0 },
    totalPages: { type: Number, min: 0 },
    lastPositionSec: { type: Number, min: 0 },
    durationSec: { type: Number, min: 0 },
    completed: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: false, updatedAt: true } },
);

progressSchema.index({ userId: 1, episodeId: 1 }, { unique: true });
progressSchema.index({ userId: 1, updatedAt: -1 });

export type ProgressDoc = HydratedDocument<IProgress>;
export const Progress = model<IProgress>('Progress', progressSchema);
