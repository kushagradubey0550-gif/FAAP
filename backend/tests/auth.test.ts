import request from 'supertest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { clearDb, startDb, stopDb } from './helpers/db';
import { createUser, login, PASSWORD } from './helpers/factory';

const app = createApp();

beforeAll(startDb);
afterEach(clearDb);
afterAll(stopDb);

describe('auth', () => {
  it('logs in with valid credentials and never leaks the password hash', async () => {
    const user = await createUser('user');
    const res = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.refreshToken).toEqual(expect.any(String));
    expect(res.body.data.user.email).toBe(user.email);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|refreshTokens/);
  });

  it('rejects a wrong password and an unknown email with the same 401', async () => {
    const user = await createUser('user');
    const wrong = await request(app).post('/api/auth/login').send({ email: user.email, password: 'nope' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'ghost@test.dev', password: 'nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('refuses sign-ups when ALLOW_REGISTRATION is false, but existing accounts still sign in', async () => {
    const user = await createUser('user');
    env.ALLOW_REGISTRATION = false;
    try {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ name: 'New', email: 'new@test.dev', password: 'a-long-password-1', dateOfBirth: '1990-01-01' });
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/Sign-ups are closed/);
      const ok = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD });
      expect(ok.status).toBe(200);
    } finally {
      env.ALLOW_REGISTRATION = true;
    }
  });

  it('validates the login body', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('blocks banned users', async () => {
    const user = await createUser('user', { isBanned: true });
    const res = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(403);
  });

  it('protects /me', async () => {
    const user = await createUser('user');
    const { accessToken } = await login(app, user.email);
    expect((await request(app).get('/api/me')).status).toBe(401);
    expect((await request(app).get('/api/me').set('Authorization', 'Bearer garbage')).status).toBe(401);
    const res = await request(app).get('/api/me').set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(String(user._id));
  });

  it('rotates refresh tokens and revokes all sessions when an old one is replayed', async () => {
    const user = await createUser('user');
    const first = await login(app, user.email);

    const rotated = await request(app).post('/api/auth/refresh').send({ refreshToken: first.refreshToken });
    expect(rotated.status).toBe(200);
    const second = rotated.body.data.refreshToken as string;
    expect(second).not.toBe(first.refreshToken);

    // Replaying the old token fails…
    const replay = await request(app).post('/api/auth/refresh').send({ refreshToken: first.refreshToken });
    expect(replay.status).toBe(401);
    // …and kills the newer session too.
    const afterReplay = await request(app).post('/api/auth/refresh').send({ refreshToken: second });
    expect(afterReplay.status).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const user = await createUser('user');
    const { refreshToken } = await login(app, user.email);
    expect((await request(app).post('/api/auth/logout').send({ refreshToken })).status).toBe(200);
    expect((await request(app).post('/api/auth/refresh').send({ refreshToken })).status).toBe(401);
  });

  it('restricts admin routes to admins', async () => {
    const reader = await createUser('user');
    const admin = await createUser('admin');
    const readerToken = (await login(app, reader.email)).accessToken;
    const adminToken = (await login(app, admin.email)).accessToken;

    expect((await request(app).get('/api/admin/series')).status).toBe(401);
    expect((await request(app).get('/api/admin/series').set('Authorization', `Bearer ${readerToken}`)).status).toBe(
      403,
    );
    expect((await request(app).get('/api/admin/series').set('Authorization', `Bearer ${adminToken}`)).status).toBe(200);
  });
});
