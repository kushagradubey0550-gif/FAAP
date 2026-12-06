import { Schema, model, type Types } from 'mongoose';

export interface ILike {
  userId: Types.ObjectId;
  episodeId: Types.ObjectId;
  createdAt: Date;
}

const likeSchema = new Schema<ILike>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    episodeId: { type: Schema.Types.ObjectId, ref: 'Episode', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

likeSchema.index({ userId: 1, episodeId: 1 }, { unique: true });

export const Like = model<ILike>('Like', likeSchema);
