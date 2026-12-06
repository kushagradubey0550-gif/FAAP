import { Schema, model, type Types } from 'mongoose';

export const PAGE_KEYS = ['about', 'terms', 'privacy', 'contact'] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

/**
 * Editable texts shown in the app (Profile) and as public web pages (/p/:key, e.g. the Play Store
 * privacy-policy URL). Body uses the simple format in utils/simpleText.ts. A page that was never
 * saved falls back to the default text in services/staticPages.ts.
 */
export interface IStaticPage {
  key: PageKey;
  title: string;
  body: string;
  /** Contact page only: where "Send feedback" emails go. */
  contactEmail?: string;
  updatedBy?: Types.ObjectId;
  updatedAt: Date;
  createdAt: Date;
}

const staticPageSchema = new Schema<IStaticPage>(
  {
    key: { type: String, enum: PAGE_KEYS, required: true, unique: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, default: '', maxlength: 50_000 },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 200 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export const StaticPage = model<IStaticPage>('StaticPage', staticPageSchema);
