import bcrypt from 'bcryptjs';
import type { Express } from 'express';
import type { Types } from 'mongoose';
import sharp from 'sharp';
import request from 'supertest';
import { Episode, episodeKeys, type IEpisode } from '../../src/models/Episode';
import { Series, type ISeries } from '../../src/models/Series';
import { User, type UserRole } from '../../src/models/User';
import { storage } from '../../src/services/storage';

export const PASSWORD = 'correct-horse-battery';

export async function createUser(role: UserRole = 'user', overrides: { email?: string; isBanned?: boolean } = {}) {
  return User.create({
    name: `${role} user`,
    email: overrides.email ?? `${role}-${Math.random().toString(36).slice(2)}@test.dev`,
    passwordHash: await bcrypt.hash(PASSWORD, 4),
    role,
    isBanned: overrides.isBanned ?? false,
  });
}

export async function login(app: Express, email: string, password = PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return res.body.data as { accessToken: string; refreshToken: string };
}

export async function createSeries(overrides: Partial<ISeries> = {}) {
  return Series.create({
    title: 'Test Series',
    slug: `test-${Math.random().toString(36).slice(2)}`,
    isPublished: true,
    ...overrides,
  });
}

/** Creates an episode with `pageCount` real (tiny) WebP pages in storage. */
export async function createEpisodeWithPages(
  seriesId: Types.ObjectId,
  overrides: Partial<IEpisode> = {},
  pageCount = 2,
) {
  const episode = await Episode.create({
    seriesId,
    number: 1,
    title: 'Test Episode',
    processingStatus: 'ready',
    publishStatus: 'published',
    publishedAt: new Date(),
    pagesVersion: 1,
    ...overrides,
  });
  const id = String(episode._id);
  const webp = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#888' } })
    .webp()
    .toBuffer();
  for (let n = 1; n <= pageCount; n++) {
    await storage.putBuffer(episodeKeys.page(id, n), webp, 'image/webp');
    await storage.putBuffer(episodeKeys.thumb(id, n), webp, 'image/webp');
    episode.pages.push({
      number: n,
      key: episodeKeys.page(id, n),
      thumbKey: episodeKeys.thumb(id, n),
      width: 40,
      height: 60,
    });
  }
  await episode.save();
  return episode;
}

/** Turns an absolute signed URL into a path supertest can request. */
export function pathOf(url: string): string {
  const u = new URL(url);
  return u.pathname + u.search;
}
