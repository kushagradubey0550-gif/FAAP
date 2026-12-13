import { http, unwrap } from './client';
import type {
  AdminComment,
  AdminConfig,
  AdminNotification,
  AdminUser,
  Paged,
  ReportGroup,
  Stats,
  ContentType,
  Episode,
  EpisodeInput,
  EpisodeWithPages,
  PageKey,
  PresignedFile,
  Series,
  SeriesInput,
  StaticPage,
  StorageUsage,
  User,
} from './types';

export const authApi = {
  login: (email: string, password: string) =>
    unwrap<{ user: User; accessToken: string; refreshToken: string }>(http.post('/auth/login', { email, password })),
  logout: (refreshToken: string) => http.post('/auth/logout', { refreshToken }).catch(() => undefined),
};

function imageForm(file: File) {
  const form = new FormData();
  form.append('image', file);
  return form;
}

export const seriesApi = {
  list: (params: { search?: string; page?: number; limit?: number }) =>
    http
      .get<{ data: Series[]; pagination: { page: number; limit: number; total: number } }>('/admin/series', { params })
      .then((r) => r.data),
  get: (id: string) => unwrap<Series>(http.get(`/admin/series/${id}`)),
  create: (input: SeriesInput) => unwrap<Series>(http.post('/admin/series', input)),
  update: (id: string, input: Partial<SeriesInput>) => unwrap<Series>(http.patch(`/admin/series/${id}`, input)),
  remove: (id: string) => http.delete(`/admin/series/${id}`),
  uploadImage: (id: string, kind: 'cover' | 'banner', file: File) =>
    unwrap<Series>(http.post(`/admin/series/${id}/${kind}`, imageForm(file))),
};

export const episodesApi = {
  list: (seriesId: string, type?: ContentType) =>
    unwrap<Episode[]>(http.get('/admin/episodes', { params: { seriesId, type } })),
  get: (id: string) => unwrap<EpisodeWithPages>(http.get(`/admin/episodes/${id}`)),
  create: (seriesId: string, input: EpisodeInput) =>
    unwrap<Episode>(http.post('/admin/episodes', { seriesId, ...input })),
  update: (id: string, input: Partial<EpisodeInput>) => unwrap<Episode>(http.patch(`/admin/episodes/${id}`, input)),
  remove: (id: string) => http.delete(`/admin/episodes/${id}`),
  uploadPdf: (id: string, file: File, onProgress: (fraction: number) => void) => {
    const form = new FormData();
    form.append('pdf', file);
    return unwrap<Episode>(
      http.post(`/admin/episodes/${id}/pdf`, form, {
        onUploadProgress: (e) => e.total && onProgress(e.loaded / e.total),
        timeout: 0,
      }),
    );
  },
  reprocess: (id: string) => unwrap<Episode>(http.post(`/admin/episodes/${id}/reprocess`)),
  uploadThumbnail: (id: string, file: File) =>
    unwrap<Episode>(http.post(`/admin/episodes/${id}/thumbnail`, imageForm(file))),
  publish: (id: string) => unwrap<Episode>(http.post(`/admin/episodes/${id}/publish`)),
  unpublish: (id: string) => unwrap<Episode>(http.post(`/admin/episodes/${id}/unpublish`)),
};

export const isProcessing = (e: Pick<Episode, 'processingStatus'>) =>
  e.processingStatus === 'uploaded' || e.processingStatus === 'processing';

export const adminApi = {
  config: () => unwrap<AdminConfig>(http.get('/admin/config')),
  usage: () => unwrap<StorageUsage>(http.get('/admin/storage/usage')),
};

/** Direct browser → storage uploads (see lib/directUpload.ts). */
export const uploadsApi = {
  presignThumbnail: (episodeId: string, contentType: 'image/webp' | 'image/jpeg' | 'image/png') =>
    unwrap<{ uploads: PresignedFile[] }>(
      http.post('/admin/uploads/presign', { episodeId, files: [{ role: 'thumbnail', contentType }] }),
    ),
  startMultipart: (episodeId: string, sizeBytes: number) =>
    unwrap<{
      key: string;
      uploadId: string;
      partSize: number;
      partCount: number;
      parts: { partNumber: number; url: string }[];
    }>(
      http.post('/admin/uploads/presign', {
        episodeId,
        multipart: { role: 'video', contentType: 'video/mp4', sizeBytes },
      }),
    ),
  complete: (body: Record<string, unknown>) => unwrap<Episode>(http.post('/admin/uploads/complete', body)),
  abort: (episodeId: string, uploadId: string) =>
    http.post('/admin/uploads/abort', { episodeId, uploadId }).catch(() => undefined),
};

// ── Phase 3 ───────────────────────────────────────────────────────────
const paged = <T>(url: string, params: object) => http.get<Paged<T>>(url, { params }).then((r) => r.data);

export const statsApi = {
  get: (days: number) => unwrap<Stats>(http.get('/admin/stats', { params: { days } })),
};

export const moderationApi = {
  reports: (params: { status?: 'open' | 'resolved' | 'dismissed'; page?: number; limit?: number }) =>
    paged<ReportGroup>('/admin/reports', params),
  resolve: (commentId: string, action: 'dismiss' | 'hide' | 'delete', banAuthor: boolean) =>
    http.post(`/admin/reports/${commentId}/resolve`, { action, banAuthor }),
  comments: (params: {
    search?: string;
    hidden?: 'true' | 'false';
    episodeId?: string;
    userId?: string;
    page?: number;
  }) => paged<AdminComment>('/admin/comments', params),
  setHidden: (id: string, isHidden: boolean) => http.patch(`/admin/comments/${id}`, { isHidden }),
  remove: (id: string) => http.delete(`/admin/comments/${id}`),
};

export const usersApi = {
  list: (params: { search?: string; banned?: 'true' | 'false'; page?: number }) =>
    paged<AdminUser>('/admin/users', params),
  setBanned: (id: string, banned: boolean) => http.patch(`/admin/users/${id}/ban`, { banned }),
  /** Deletes the account and all its data (same as "Delete account" in the app). */
  remove: (id: string) => http.delete(`/admin/users/${id}`),
  /** Corrects a reader's date of birth (they can only add it once themselves); null clears it. */
  setDateOfBirth: (id: string, dateOfBirth: string | null) =>
    http.patch(`/admin/users/${id}/date-of-birth`, { dateOfBirth }),
};

export const notificationsApi = {
  list: (page: number) => paged<AdminNotification>('/admin/notifications', { page, limit: 20 }),
  status: () => unwrap<{ pushEnabled: boolean; devices: number }>(http.get('/admin/notifications/status')),
  broadcast: (input: { title: string; body: string; seriesId?: string; episodeId?: string }) =>
    unwrap<AdminNotification & { pushEnabled: boolean }>(http.post('/admin/notifications', input)),
};

export const pagesApi = {
  list: () => unwrap<StaticPage[]>(http.get('/admin/pages')),
  save: (key: PageKey, input: { title: string; body: string; contactEmail?: string }) =>
    unwrap<StaticPage>(http.put(`/admin/pages/${key}`, input)),
  reset: (key: PageKey) => unwrap<StaticPage>(http.post(`/admin/pages/${key}/reset`)),
};
