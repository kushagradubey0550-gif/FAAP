import { Schema, model, type Types } from 'mongoose';

export interface IRating {
  userId: Types.ObjectId;
  episodeId: Types.ObjectId;
  seriesId: Types.ObjectId;
  /** 1–5 stars. */
  value: number;
  createdAt: Date;
  updatedAt: Date;
}

const ratingSchema = new Schema<IRating>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    episodeId: { type: Schema.Types.ObjectId, ref: 'Episode', required: true },
    seriesId: { type: Schema.Types.ObjectId, ref: 'Series', required: true },
    value: { type: Number, required: true, min: 1, max: 5 },
  },
  { timestamps: true },
);

ratingSchema.index({ userId: 1, episodeId: 1 }, { unique: true });
ratingSchema.index({ episodeId: 1 });
ratingSchema.index({ seriesId: 1 });

export const Rating = model<IRating>('Rating', ratingSchema);
