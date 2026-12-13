import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { isAdult, toIsoDate } from '../utils/age';

export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const READING_MODES = ['vertical', 'horizontal'] as const;
export type ReadingMode = (typeof READING_MODES)[number];
export const READING_DIRECTIONS = ['ltr', 'rtl'] as const;
export type ReadingDirection = (typeof READING_DIRECTIONS)[number];

export interface IUser {
  name: string;
  email: string;
  passwordHash: string;
  avatarUrl?: string;
  role: UserRole;
  isBanned: boolean;
  /** Date of birth (UTC midnight). Asked at signup; older accounts add it once. Readers can't change it. */
  dateOfBirth?: Date;
  fcmTokens: string[];
  /** Days in a row with reading; lastReadDate is the reader's local date (stored as UTC midnight). */
  streak: { current: number; longest: number; lastReadDate?: Date };
  /** Earned badges (keys from services/badges.ts). */
  badges: { key: string; earnedAt: Date }[];
  settings: {
    theme: 'dark' | 'light' | 'system';
    /** null/undefined = follow each series' default */
    readingMode?: ReadingMode;
    readingDirection?: ReadingDirection;
    /** Video: count down to the next episode when one ends. */
    autoplayNext: boolean;
    /** Skip prefetching the next episode. */
    dataSaver: boolean;
    /** Show 18+ series (only takes effect for adults). */
    showMature: boolean;
    notifications: { newEpisodes: boolean; newSeries: boolean };
  };
  /** Pending password-reset code (hashed). */
  passwordReset?: { codeHash: string; expiresAt: Date; issuedAt: Date; attempts: number };
  /** Users whose comments this user doesn't want to see (Play Store "block"). */
  blockedUserIds: Types.ObjectId[];
  /** Notifications created before this are "read". */
  notificationsReadAt?: Date;
  /** Last day the user was active (for daily active-user stats). */
  lastActiveAt?: Date;
  /** Active refresh-token ids (one per signed-in device), used for rotation + revocation. */
  refreshTokens: { jti: string; expiresAt: Date }[];
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    avatarUrl: String,
    role: { type: String, enum: USER_ROLES, default: 'user' },
    isBanned: { type: Boolean, default: false },
    dateOfBirth: Date,
    fcmTokens: { type: [String], default: [], select: false },
    blockedUserIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    notificationsReadAt: Date,
    lastActiveAt: Date,
    streak: {
      current: { type: Number, default: 0 },
      longest: { type: Number, default: 0 },
      lastReadDate: Date,
    },
    badges: { type: [{ _id: false, key: String, earnedAt: Date }], default: [] },
    settings: {
      theme: { type: String, enum: ['dark', 'light', 'system'], default: 'dark' },
      readingMode: { type: String, enum: READING_MODES },
      readingDirection: { type: String, enum: READING_DIRECTIONS },
      autoplayNext: { type: Boolean, default: true },
      dataSaver: { type: Boolean, default: false },
      showMature: { type: Boolean, default: false },
      notifications: {
        newEpisodes: { type: Boolean, default: true },
        newSeries: { type: Boolean, default: true },
      },
    },
    refreshTokens: {
      type: [{ _id: false, jti: String, expiresAt: Date }],
      default: [],
      select: false,
    },
    passwordReset: {
      type: { _id: false, codeHash: String, expiresAt: Date, issuedAt: Date, attempts: Number },
      select: false,
    },
  },
  { timestamps: true },
);

export type UserDoc = HydratedDocument<IUser>;
export const User = model<IUser>('User', userSchema);

/** Mature (18+) series are shown to admins, and to adults who turned on "Show mature content". */
export function canSeeMatureUser(u: Pick<IUser, 'role' | 'dateOfBirth'> & { settings?: Partial<IUser['settings']> }) {
  return u.role === 'admin' || (!!u.settings?.showMature && isAdult(u.dateOfBirth));
}

/** Shape returned by the API — never includes secrets. */
export function toPublicUser(u: UserDoc | (IUser & { _id: Types.ObjectId })) {
  return {
    id: String(u._id),
    name: u.name,
    email: u.email,
    avatarUrl: u.avatarUrl ?? null,
    role: u.role,
    isBanned: u.isBanned,
    /** `YYYY-MM-DD`, or null for older accounts that haven't added it yet. */
    dateOfBirth: toIsoDate(u.dateOfBirth),
    isAdult: isAdult(u.dateOfBirth),
    /** What the server actually shows: admins always; readers when 18+ and showMature is on. */
    canSeeMature: canSeeMatureUser(u),
    streak: {
      current: u.streak?.current ?? 0,
      longest: u.streak?.longest ?? 0,
      lastReadDate: u.streak?.lastReadDate ? u.streak.lastReadDate.toISOString().slice(0, 10) : null,
    },
    settings: {
      theme: u.settings?.theme ?? 'dark',
      readingMode: u.settings?.readingMode ?? null,
      readingDirection: u.settings?.readingDirection ?? null,
      autoplayNext: u.settings?.autoplayNext ?? true,
      dataSaver: u.settings?.dataSaver ?? false,
      showMature: u.settings?.showMature ?? false,
      notifications: u.settings?.notifications ?? { newEpisodes: true, newSeries: true },
    },
    createdAt: u.createdAt,
  };
}
