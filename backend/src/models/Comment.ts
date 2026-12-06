import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export interface IComment {
  episodeId: Types.ObjectId;
  seriesId: Types.ObjectId;
  /** Missing on a "Comment deleted" placeholder (its author deleted their account). */
  userId?: Types.ObjectId;
  /** Replies point at a top-level comment (one level of nesting). */
  parentId?: Types.ObjectId;
  text: string;
  /** Hidden comments are only visible to admins. */
  isHidden: boolean;
  hiddenReason?: 'reports' | 'admin';
  /** Open reports on this comment. */
  reportCount: number;
  replyCount: number;
  /**
   * Set when the author deleted their account but others had replied: the comment stays as an
   * empty "Comment deleted" placeholder so the replies keep their thread.
   */
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const commentSchema = new Schema<IComment>(
  {
    episodeId: { type: Schema.Types.ObjectId, ref: 'Episode', required: true },
    seriesId: { type: Schema.Types.ObjectId, ref: 'Series', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    parentId: { type: Schema.Types.ObjectId, ref: 'Comment' },
    text: { type: String, default: '', maxlength: 1000 },
    isHidden: { type: Boolean, default: false },
    hiddenReason: { type: String, enum: ['reports', 'admin'] },
    reportCount: { type: Number, default: 0 },
    replyCount: { type: Number, default: 0 },
    deletedAt: Date,
  },
  { timestamps: true },
);

commentSchema.index({ episodeId: 1, parentId: 1, createdAt: -1 });
commentSchema.index({ userId: 1, createdAt: -1 });
commentSchema.index({ isHidden: 1, createdAt: -1 });

export type CommentDoc = HydratedDocument<IComment>;
export const Comment = model<IComment>('Comment', commentSchema);
