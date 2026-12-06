/**
 * JWT access + refresh tokens with refresh-token rotation.
 *
 * Each refresh token carries a `jti` that is stored on the user. Using a refresh
 * token removes its jti and issues a new pair. If a token with an unknown jti is
 * presented (i.e. an already-rotated token was replayed), every session of that
 * user is revoked, since the token was probably stolen.
 */
import crypto from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { User, type UserDoc, type UserRole } from '../models/User';
import { AppError } from '../utils/AppError';

const MAX_SESSIONS = 10;

interface AccessPayload {
  sub: string;
  role: UserRole;
}
interface RefreshPayload {
  sub: string;
  jti: string;
  exp: number;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export function signAccessToken(user: { id: string; role: UserRole }): string {
  const payload: AccessPayload = { sub: user.id, role: user.role };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.ACCESS_TOKEN_TTL as SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessPayload {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessPayload;
  } catch {
    throw AppError.unauthorized('Invalid or expired access token');
  }
}

/** Issues a new token pair and records the refresh token's jti on the user (user must be loaded with +refreshTokens). */
export async function issueTokens(user: UserDoc): Promise<TokenPair> {
  const jti = crypto.randomUUID();
  const refreshToken = jwt.sign({ sub: String(user._id), jti }, env.JWT_REFRESH_SECRET, {
    expiresIn: env.REFRESH_TOKEN_TTL as SignOptions['expiresIn'],
  });
  const { exp } = jwt.decode(refreshToken) as RefreshPayload;

  const now = new Date();
  const active = (user.refreshTokens ?? []).filter((t) => t.expiresAt > now);
  active.push({ jti, expiresAt: new Date(exp * 1000) });
  user.refreshTokens = active.slice(-MAX_SESSIONS);
  await user.save();

  return { accessToken: signAccessToken({ id: String(user._id), role: user.role }), refreshToken };
}

function verifyRefreshToken(token: string): RefreshPayload {
  try {
    return jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshPayload;
  } catch {
    throw AppError.unauthorized('Invalid or expired refresh token');
  }
}

export async function rotateRefreshToken(token: string): Promise<{ user: UserDoc; tokens: TokenPair }> {
  const payload = verifyRefreshToken(token);
  const user = await User.findById(payload.sub).select('+refreshTokens');
  if (!user) throw AppError.unauthorized('Invalid refresh token');

  const known = user.refreshTokens.some((t) => t.jti === payload.jti);
  if (!known) {
    // Replay of a rotated token → revoke every session.
    user.refreshTokens = [];
    await user.save();
    throw AppError.unauthorized('Refresh token was already used; please sign in again');
  }
  if (user.isBanned) throw AppError.forbidden('This account is banned');

  user.refreshTokens = user.refreshTokens.filter((t) => t.jti !== payload.jti);
  const tokens = await issueTokens(user);
  return { user, tokens };
}

export async function revokeRefreshToken(token: string): Promise<void> {
  let payload: RefreshPayload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    return; // logging out with a bad token is a no-op
  }
  await User.updateOne({ _id: payload.sub }, { $pull: { refreshTokens: { jti: payload.jti } } });
}
