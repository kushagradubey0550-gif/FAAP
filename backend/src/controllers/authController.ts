import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env';
import { READING_DIRECTIONS, READING_MODES, toPublicUser, User } from '../models/User';
import { deleteAccount } from '../services/accountDeletion';
import { issueTokens, revokeRefreshToken, rotateRefreshToken } from '../services/authTokens';
import { sendMail } from '../services/mailer';
import { bumpDaily, markActive } from '../services/stats';
import { AppError } from '../utils/AppError';
import { ADULT_AGE, birthCutoff, dateOfBirthSchema, isAdult, MIN_SIGNUP_AGE } from '../utils/age';
import { ok } from '../utils/response';
import { parse } from '../utils/validate';

// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const BCRYPT_ROUNDS = 10;
const RESET_MAX_ATTEMPTS = 5;
/** Don't send another code to the same account more often than this. */
const RESET_RESEND_MS = 60_000;

const email = z.string().trim().toLowerCase().email().max(200);
const newPassword = z.string().min(8, 'Use at least 8 characters').max(200);

const loginSchema = z.object({ email, password: z.string().min(1).max(200) });
const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email,
  password: newPassword,
  dateOfBirth: dateOfBirthSchema,
});
const refreshSchema = z.object({ refreshToken: z.string().min(1) });
const forgotSchema = z.object({ email });
const resetSchema = z.object({
  email,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
  password: newPassword,
});
const updateMeSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  /** Only for accounts that don't have one yet; it can't be changed afterwards (an admin can correct it). */
  dateOfBirth: dateOfBirthSchema.optional(),
  settings: z
    .object({
      theme: z.enum(['dark', 'light', 'system']),
      /** null = follow each series' default */
      readingMode: z.enum(READING_MODES).nullable(),
      readingDirection: z.enum(READING_DIRECTIONS).nullable(),
      autoplayNext: z.boolean(),
      dataSaver: z.boolean(),
      /** Needs a date of birth showing 18+. */
      showMature: z.boolean(),
      notifications: z.object({ newEpisodes: z.boolean(), newSeries: z.boolean() }).partial(),
    })
    .partial()
    .optional(),
});

export async function register(req: Request, res: Response) {
  if (!env.ALLOW_REGISTRATION) throw AppError.forbidden('Sign-ups are closed on this server');
  const body = parse(registerSchema, req.body);
  if (body.dateOfBirth.getTime() > birthCutoff(MIN_SIGNUP_AGE).getTime()) {
    throw AppError.badRequest(`You must be at least ${MIN_SIGNUP_AGE} to create an account`);
  }
  if (await User.exists({ email: body.email })) {
    throw AppError.conflict('An account with this email already exists');
  }
  const user = await User.create({
    name: body.name,
    email: body.email,
    passwordHash: await bcrypt.hash(body.password, BCRYPT_ROUNDS),
    dateOfBirth: body.dateOfBirth,
  });
  const withTokens = await User.findById(user._id).select('+refreshTokens');
  const tokens = await issueTokens(withTokens!);
  void bumpDaily('newUsers');
  void markActive(String(user._id));
  return ok(res, { user: toPublicUser(user), ...tokens }, { status: 201 });
}

export async function login(req: Request, res: Response) {
  const { email: addr, password } = parse(loginSchema, req.body);
  const user = await User.findOne({ email: addr }).select('+passwordHash +refreshTokens');
  const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) throw AppError.unauthorized('Invalid email or password');
  if (user.isBanned) throw AppError.forbidden('This account is banned');

  const tokens = await issueTokens(user);
  void markActive(String(user._id));
  return ok(res, { user: toPublicUser(user), ...tokens });
}

export async function refresh(req: Request, res: Response) {
  const { refreshToken } = parse(refreshSchema, req.body);
  const { user, tokens } = await rotateRefreshToken(refreshToken);
  void markActive(String(user._id));
  return ok(res, { user: toPublicUser(user), ...tokens });
}

export async function logout(req: Request, res: Response) {
  const { refreshToken } = parse(refreshSchema, req.body);
  await revokeRefreshToken(refreshToken);
  return ok(res, null, { message: 'Logged out' });
}

export async function me(req: Request, res: Response) {
  const user = await User.findById(req.user!.id);
  if (!user) throw AppError.unauthorized('User no longer exists');
  return ok(res, toPublicUser(user));
}

/** Name and app settings. Settings fields are optional; `null` reading mode/direction = follow the series. */
export async function updateMe(req: Request, res: Response) {
  const body = parse(updateMeSchema, req.body);
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ''> = {};
  if (body.name !== undefined) $set.name = body.name;
  const s = body.settings ?? {};

  if (body.dateOfBirth !== undefined || s.showMature === true) {
    const current = await User.findById(req.user!.id).select('dateOfBirth role').lean();
    if (!current) throw AppError.unauthorized('User no longer exists');
    let dob = current.dateOfBirth;
    if (body.dateOfBirth !== undefined) {
      if (dob && dob.getTime() !== body.dateOfBirth.getTime()) {
        throw AppError.conflict("Your date of birth is already saved and can't be changed. Contact us if it's wrong.");
      }
      dob = body.dateOfBirth;
      $set.dateOfBirth = dob;
    }
    if (s.showMature === true && current.role !== 'admin') {
      if (!dob) throw AppError.badRequest('Add your date of birth first');
      if (!isAdult(dob)) throw AppError.forbidden(`Mature content is only available from age ${ADULT_AGE}`);
    }
  }
  if (s.showMature !== undefined) $set['settings.showMature'] = s.showMature;
  for (const key of ['theme', 'autoplayNext', 'dataSaver'] as const) {
    if (s[key] !== undefined) $set[`settings.${key}`] = s[key];
  }
  for (const key of ['readingMode', 'readingDirection'] as const) {
    if (s[key] === null) $unset[`settings.${key}`] = '';
    else if (s[key] !== undefined) $set[`settings.${key}`] = s[key];
  }
  for (const [key, value] of Object.entries(s.notifications ?? {})) {
    if (value !== undefined) $set[`settings.notifications.${key}`] = value;
  }
  const user = await User.findByIdAndUpdate(
    req.user!.id,
    { $set, $unset },
    { returnDocument: 'after', runValidators: true },
  );
  if (!user) throw AppError.unauthorized('User no longer exists');
  return ok(res, toPublicUser(user));
}

/**
 * DELETE /me {password} — deletes the account and everything linked to it, immediately.
 * Admin accounts can't be deleted from the app.
 */
export async function deleteMe(req: Request, res: Response) {
  const { password } = parse(z.object({ password: z.string().min(1).max(200) }), req.body);
  const user = await User.findById(req.user!.id).select('+passwordHash');
  if (!user) throw AppError.unauthorized('User no longer exists');
  if (!(await bcrypt.compare(password, user.passwordHash))) throw AppError.forbidden('Incorrect password');
  if (user.role === 'admin') throw AppError.forbidden("Admin accounts can't be deleted from the app");
  await deleteAccount(String(user._id));
  return ok(res, null, { message: 'Account deleted' });
}

function hashCode(userId: string, code: string) {
  return crypto.createHmac('sha256', env.JWT_REFRESH_SECRET).update(`${userId}:${code}`).digest('hex');
}

const FORGOT_MESSAGE = 'If an account exists for that email, a 6-digit code is on its way.';

/** Emails a 6-digit reset code. Always answers the same way, so it can't be used to probe for accounts. */
export async function forgotPassword(req: Request, res: Response) {
  const { email: addr } = parse(forgotSchema, req.body);
  const user = await User.findOne({ email: addr }).select('+passwordReset');
  const recent = user?.passwordReset && Date.now() - user.passwordReset.issuedAt.getTime() < RESET_RESEND_MS;
  if (user && !user.isBanned && !recent) {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const now = new Date();
    user.passwordReset = {
      codeHash: hashCode(String(user._id), code),
      issuedAt: now,
      expiresAt: new Date(now.getTime() + env.RESET_CODE_TTL_MINUTES * 60_000),
      attempts: 0,
    };
    await user.save();
    await sendMail({
      to: user.email,
      subject: `${env.APP_NAME} password reset code: ${code}`,
      text:
        `Hi ${user.name},\n\nYour ${env.APP_NAME} password reset code is ${code}.\n` +
        `It expires in ${env.RESET_CODE_TTL_MINUTES} minutes. Enter it in the app with your new password.\n\n` +
        `If you didn't ask for this, you can ignore this email.`,
    }).catch((err: unknown) => console.error('[mail] failed to send reset code:', err));
  }
  return ok(res, null, { message: FORGOT_MESSAGE });
}

/** Checks the code, sets the new password, signs out every device and signs this one in. */
export async function resetPassword(req: Request, res: Response) {
  const body = parse(resetSchema, req.body);
  const invalid = () => AppError.badRequest('Invalid or expired code');
  const user = await User.findOne({ email: body.email }).select('+passwordReset +refreshTokens');
  const pending = user?.passwordReset;
  if (!user || !pending || pending.expiresAt.getTime() < Date.now() || pending.attempts >= RESET_MAX_ATTEMPTS) {
    throw invalid();
  }
  const expected = Buffer.from(pending.codeHash, 'hex');
  const given = Buffer.from(hashCode(String(user._id), body.code), 'hex');
  if (!crypto.timingSafeEqual(expected, given)) {
    pending.attempts += 1;
    user.markModified('passwordReset');
    await user.save();
    throw invalid();
  }
  if (user.isBanned) throw AppError.forbidden('This account is banned');

  user.passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);
  user.passwordReset = undefined;
  user.refreshTokens = []; // sign out everywhere else
  const tokens = await issueTokens(user);
  return ok(res, { user: toPublicUser(user), ...tokens }, { message: 'Password updated' });
}
