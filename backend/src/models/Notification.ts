import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { CONTENT_TYPES, type ContentType } from './Episode';

export const NOTIFICATION_TYPES = ['new_episode', 'new_series', 'broadcast'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * One row per announcement (not per user). The in-app inbox is computed per reader:
 * `all` = everyone; `favorites` = readers who favorite `seriesId`.
 */
export interface INotification {
  type: NotificationType;
  audience: 'all' | 'favorites';
  title: string;
  body: string;
  seriesId?: Types.ObjectId;
  episodeId?: Types.ObjectId;
  contentType?: ContentType;
  /** Push delivery stats (devices). */
  sentCount: number;
  failedCount: number;
  createdBy?: Types.ObjectId;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    audience: { type: String, enum: ['all', 'favorites'], required: true },
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, default: '', maxlength: 500 },
    seriesId: { type: Schema.Types.ObjectId, ref: 'Series' },
    episodeId: { type: Schema.Types.ObjectId, ref: 'Episode' },
    contentType: { type: String, enum: CONTENT_TYPES },
    sentCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

notificationSchema.index({ audience: 1, createdAt: -1 });
notificationSchema.index({ seriesId: 1, createdAt: -1 });

export type NotificationDoc = HydratedDocument<INotification>;
export const Notification = model<INotification>('Notification', notificationSchema);
