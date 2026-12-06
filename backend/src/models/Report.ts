import { Schema, model, type Types } from 'mongoose';

export const REPORT_REASONS = ['spam', 'abuse', 'spoiler', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_STATUSES = ['open', 'resolved', 'dismissed'] as const;

export interface IReport {
  reporterId: Types.ObjectId;
  commentId: Types.ObjectId;
  reason: ReportReason;
  note?: string;
  status: (typeof REPORT_STATUSES)[number];
  /** What the moderator did: hide / delete / dismiss. */
  action?: string;
  resolvedAt?: Date;
  createdAt: Date;
}

const reportSchema = new Schema<IReport>(
  {
    reporterId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    commentId: { type: Schema.Types.ObjectId, ref: 'Comment', required: true },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    note: { type: String, maxlength: 500 },
    status: { type: String, enum: REPORT_STATUSES, default: 'open' },
    action: String,
    resolvedAt: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// One report per reader per comment.
reportSchema.index({ reporterId: 1, commentId: 1 }, { unique: true });
reportSchema.index({ status: 1, createdAt: -1 });
reportSchema.index({ commentId: 1, status: 1 });

export const Report = model<IReport>('Report', reportSchema);
