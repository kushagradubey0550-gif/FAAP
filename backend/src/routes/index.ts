import { Router } from 'express';
import * as adminEpisodes from '../controllers/adminEpisodeController';
import * as adminSeries from '../controllers/adminSeriesController';
import * as auth from '../controllers/authController';
import * as adminStorage from '../controllers/adminStorageController';
import * as adminModeration from '../controllers/adminModerationController';
import * as adminStats from '../controllers/adminStatsController';
import * as catalog from '../controllers/catalogController';
import * as comments from '../controllers/commentController';
import * as cron from '../controllers/cronController';
import * as engagement from '../controllers/engagementController';
import * as notifications from '../controllers/notificationController';
import * as favorites from '../controllers/favoriteController';
import * as pages from '../controllers/pageController';
import * as progress from '../controllers/progressController';
import * as streak from '../controllers/streakController';
import * as uploads from '../controllers/uploadController';
import { optionalAuth, requireAdminOrIngestKey, requireAuth } from '../middleware/auth';
import { requireActiveUser } from '../middleware/activeUser';
import { authLimiter, commentLimiter } from '../middleware/rateLimit';
import { imageUpload, pdfUpload } from '../middleware/upload';

export const apiRouter = Router();

// ── Auth ─────────────────────────────────────────────────────────────
apiRouter.post('/auth/register', authLimiter, auth.register);
apiRouter.post('/auth/login', authLimiter, auth.login);
apiRouter.post('/auth/refresh', authLimiter, auth.refresh);
apiRouter.post('/auth/logout', auth.logout);
apiRouter.post('/auth/forgot-password', authLimiter, auth.forgotPassword);
apiRouter.post('/auth/reset-password', authLimiter, auth.resetPassword);
apiRouter.get('/me', requireAuth, auth.me);
apiRouter.patch('/me', requireAuth, auth.updateMe);
apiRouter.delete('/me', authLimiter, requireAuth, auth.deleteMe);
apiRouter.post('/me/fcm-token', requireAuth, notifications.addToken);
apiRouter.delete('/me/fcm-token', requireAuth, notifications.removeToken);
apiRouter.get('/me/blocked', requireAuth, engagement.listBlocked);
apiRouter.post('/users/:id/block', requireAuth, engagement.block);
apiRouter.delete('/users/:id/block', requireAuth, engagement.unblock);

// ── Notifications inbox (guests see announcements for everyone) ──────
apiRouter.get('/notifications', optionalAuth, notifications.inbox);
apiRouter.post('/notifications/read', requireAuth, notifications.markRead);

// ── Engagement: likes, ratings, comments, reports ────────────────────
apiRouter.post('/episodes/:id/like', requireActiveUser, engagement.like);
apiRouter.delete('/episodes/:id/like', requireActiveUser, engagement.unlike);
apiRouter.put('/episodes/:id/rating', requireActiveUser, engagement.rate);
apiRouter.delete('/episodes/:id/rating', requireActiveUser, engagement.unrate);
apiRouter.get('/episodes/:id/comments', optionalAuth, comments.list);
apiRouter.post('/episodes/:id/comments', commentLimiter, requireActiveUser, comments.create);
apiRouter.delete('/comments/:id', requireAuth, comments.remove);
apiRouter.post('/comments/:id/report', commentLimiter, requireActiveUser, comments.report);

// ── Scheduler wake-up for sleeping free hosts ────────────────────────
apiRouter.post('/internal/cron', cron.run);

// ── Reader accounts: progress, history, favorites ────────────────────
apiRouter.put('/progress/:episodeId', requireAuth, progress.saveProgress);
apiRouter.post('/progress/sync', requireAuth, progress.syncProgress);
apiRouter.get('/progress/continue', requireAuth, progress.continueList);
apiRouter.get('/history', requireAuth, progress.history);
apiRouter.post('/episodes/:id/read', requireAuth, streak.markRead);
apiRouter.get('/me/badges', requireAuth, streak.badges);
apiRouter.get('/favorites', requireAuth, favorites.list);
apiRouter.post('/favorites/sync', requireAuth, favorites.sync);
apiRouter.post('/favorites/:seriesId', requireAuth, favorites.add);
apiRouter.delete('/favorites/:seriesId', requireAuth, favorites.remove);

// ── Public catalog (guests allowed; admins may preview drafts) ───────
apiRouter.get('/config', catalog.getConfig);
apiRouter.get('/pages/:key', pages.get);
apiRouter.get('/home', optionalAuth, catalog.getHome);
apiRouter.get('/series', optionalAuth, catalog.listSeries);
apiRouter.get('/genres', optionalAuth, catalog.listGenres);
apiRouter.get('/series/:id', optionalAuth, catalog.getSeries);
apiRouter.get('/series/:id/episodes', optionalAuth, catalog.listSeriesEpisodes);
apiRouter.get('/series/:id/recommendations', optionalAuth, catalog.recommendations);
apiRouter.get('/episodes/:id', optionalAuth, catalog.getEpisode);

// ── Admin ────────────────────────────────────────────────────────────
// Admin user token, or the ingest CLI's X-Ingest-Key (admin scope only).
const admin = Router();
admin.use(requireAdminOrIngestKey);

admin.get('/series', adminSeries.list);
admin.post('/series', adminSeries.create);
admin.get('/series/:id', adminSeries.get);
admin.patch('/series/:id', adminSeries.update);
admin.delete('/series/:id', adminSeries.remove);
admin.post('/series/:id/cover', imageUpload, adminSeries.uploadCover);
admin.post('/series/:id/banner', imageUpload, adminSeries.uploadBanner);
admin.post('/series/:id/image/presign', adminSeries.presignImage);
admin.post('/series/:id/image/complete', adminSeries.completeImage);

admin.get('/episodes', adminEpisodes.list);
admin.post('/episodes', adminEpisodes.create);
admin.get('/episodes/:id', adminEpisodes.get);
admin.patch('/episodes/:id', adminEpisodes.update);
admin.delete('/episodes/:id', adminEpisodes.remove);
admin.post('/episodes/:id/pdf', pdfUpload, adminEpisodes.uploadPdf);
admin.post('/episodes/:id/reprocess', adminEpisodes.reprocess);
admin.post('/episodes/:id/thumbnail', imageUpload, adminEpisodes.uploadThumbnail);
admin.post('/episodes/:id/publish', adminEpisodes.publish);
admin.post('/episodes/:id/unpublish', adminEpisodes.unpublish);

// Direct-to-storage uploads (admin panel + ingest CLI) and storage budget.
admin.post('/uploads/presign', uploads.presign);
admin.post('/uploads/complete', uploads.complete);
admin.post('/uploads/abort', uploads.abort);
admin.get('/storage/usage', adminStorage.usage);
admin.get('/storage/verify', adminStorage.verify);
admin.get('/config', adminStorage.adminConfig);

// Dashboard, moderation, readers, notifications.
admin.get('/stats', adminStats.stats);
admin.get('/reports', adminModeration.reports);
admin.post('/reports/:commentId/resolve', adminModeration.resolve);
admin.get('/comments', adminModeration.comments);
admin.patch('/comments/:id', adminModeration.updateComment);
admin.delete('/comments/:id', adminModeration.removeComment);
admin.get('/users', adminModeration.users);
admin.patch('/users/:id/ban', adminModeration.ban);
admin.patch('/users/:id/date-of-birth', adminModeration.setDateOfBirth);
admin.delete('/users/:id', adminModeration.removeUser);
admin.get('/notifications', notifications.adminList);
admin.post('/notifications', notifications.adminBroadcast);
admin.get('/notifications/status', notifications.pushStatus);
admin.get('/pages', pages.adminList);
admin.put('/pages/:key', pages.adminSave);
admin.post('/pages/:key/reset', pages.adminReset);

apiRouter.use('/admin', admin);
