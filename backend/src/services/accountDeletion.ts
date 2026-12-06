/**
 * Account deletion (Play Store requirement): removes the reader and everything linked to them,
 * and fixes the counters other readers see. Comments that others replied to become empty
 * "Comment deleted" placeholders, so those replies keep their thread.
 */
import { Types } from 'mongoose';
import { Comment } from '../models/Comment';
import { Episode } from '../models/Episode';
import { Favorite } from '../models/Favorite';
import { Like } from '../models/Like';
import { Progress } from '../models/Progress';
import { Rating } from '../models/Rating';
import { Report } from '../models/Report';
import { User } from '../models/User';
import { refreshRatings } from '../controllers/engagementController';
import { deleteComment } from '../controllers/commentController';

export async function deleteAccount(userId: string): Promise<void> {
  const id = new Types.ObjectId(userId);

  // Likes: drop them and lower each episode's count.
  const likes = await Like.find({ userId: id }).select('episodeId').lean();
  if (likes.length) {
    await Episode.updateMany(
      { _id: { $in: likes.map((l) => l.episodeId) }, likes: { $gt: 0 } },
      { $inc: { likes: -1 } },
      { timestamps: false },
    );
    await Like.deleteMany({ userId: id });
  }

  // Ratings: drop them, then recompute the averages they were part of.
  const ratings = await Rating.find({ userId: id }).select('episodeId seriesId').lean();
  if (ratings.length) {
    await Rating.deleteMany({ userId: id });
    for (const r of ratings) await refreshRatings(r.episodeId, r.seriesId);
  }

  // Comments: replies first (they may be under the user's own comments), then top-level ones.
  const replies = await Comment.find({ userId: id, parentId: { $exists: true } }).lean();
  for (const c of replies) await deleteComment(c);
  const topLevel = await Comment.find({ userId: id, parentId: { $exists: false } }).lean();
  for (const c of topLevel) {
    if (await Comment.exists({ parentId: c._id })) {
      await Comment.updateOne(
        { _id: c._id },
        { $set: { text: '', deletedAt: new Date(), reportCount: 0 }, $unset: { userId: '' } },
        { timestamps: false },
      );
      // A placeholder isn't a comment anyone can read: it leaves the episode's count.
      if (!c.isHidden)
        await Episode.updateOne({ _id: c.episodeId }, { $inc: { commentCount: -1 } }, { timestamps: false });
      await Report.updateMany(
        { commentId: c._id, status: 'open' },
        { $set: { status: 'resolved', action: 'deleted', resolvedAt: new Date() } },
      );
    } else {
      await deleteComment(c);
    }
  }

  // Reports the user sent: remove them and update the open-report counts.
  const sent = await Report.find({ reporterId: id, status: 'open' }).select('commentId').lean();
  await Report.deleteMany({ reporterId: id });
  for (const r of sent) {
    const reportCount = await Report.countDocuments({ commentId: r.commentId, status: 'open' });
    await Comment.updateOne({ _id: r.commentId }, { $set: { reportCount } }, { timestamps: false });
  }
  // (A comment that was auto-hidden stays hidden until a moderator reviews it.)

  await Promise.all([
    Progress.deleteMany({ userId: id }),
    Favorite.deleteMany({ userId: id }),
    User.updateMany({ blockedUserIds: id }, { $pull: { blockedUserIds: id } }),
  ]);
  // Push tokens, sessions, streak and badges live on the user document.
  await User.deleteOne({ _id: id });
}
