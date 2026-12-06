import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiGet } from './client';
import type { AppConfig, ContentType, EpisodeDetail, EpisodeSummary, Genre, HomeData, Series, SeriesStatus } from './types';

const PAGE_SIZE = 20;

export const queryKeys = {
  config: ['config'] as const,
  seriesList: (f: SeriesFilters) => ['series', 'list', f] as const,
  seriesByIds: (ids: string[]) => ['series', 'byIds', ids] as const,
  genres: ['genres'] as const,
  series: (id: string) => ['series', id] as const,
  home: ['home'] as const,
  episodes: (seriesId: string, order: 'asc' | 'desc', type: ContentType) =>
    ['series', seriesId, 'episodes', type, order] as const,
  episode: (id: string) => ['episode', id] as const,
  recommendations: (id: string) => ['series', id, 'recommendations'] as const,
};

export function fetchEpisode(id: string) {
  return apiGet<EpisodeDetail>(`/episodes/${id}`).then((r) => r.data);
}

export function useAppConfig() {
  return useQuery({
    queryKey: queryKeys.config,
    queryFn: () => apiGet<AppConfig>('/config').then((r) => r.data),
    staleTime: 60 * 60 * 1000,
  });
}

export interface SeriesFilters {
  sort: 'latest' | 'popular' | 'az';
  search?: string;
  genre?: string;
  status?: SeriesStatus;
  type?: ContentType;
}

/** Library grid (search, filters, sort) with infinite scroll. */
export function useSeriesList(filters: SeriesFilters) {
  return useInfiniteQuery({
    queryKey: queryKeys.seriesList(filters),
    queryFn: ({ pageParam }) => apiGet<Series[]>('/series', { page: pageParam, limit: PAGE_SIZE, ...filters }),
    initialPageParam: 1,
    getNextPageParam: (last) => {
      const p = last.pagination;
      return p && p.page * p.limit < p.total ? p.page + 1 : undefined;
    },
  });
}

/** Series cards for a list of ids (favorites), in the given order. */
export function useSeriesByIds(ids: string[]) {
  return useQuery({
    queryKey: queryKeys.seriesByIds(ids),
    enabled: ids.length > 0,
    queryFn: async () => {
      const res = await apiGet<Series[]>('/series', { ids: ids.slice(0, 100).join(','), limit: 100 });
      const byId = new Map(res.data.map((s) => [s.id, s]));
      return ids.map((id) => byId.get(id)).filter((s): s is Series => !!s);
    },
    placeholderData: (prev) => prev,
  });
}

export function useGenres() {
  return useQuery({
    queryKey: queryKeys.genres,
    queryFn: () => apiGet<Genre[]>('/genres').then((r) => r.data),
    staleTime: 10 * 60 * 1000,
  });
}

export function useSeries(id: string) {
  return useQuery({
    queryKey: queryKeys.series(id),
    queryFn: () => apiGet<Series>(`/series/${id}`).then((r) => r.data),
  });
}

/** "More like this" for a series (shared genres, then popular). */
export function useRecommendations(seriesId: string) {
  return useQuery({
    queryKey: queryKeys.recommendations(seriesId),
    queryFn: () => apiGet<Series[]>(`/series/${seriesId}/recommendations`, { limit: 10 }).then((r) => r.data),
    staleTime: 10 * 60 * 1000,
  });
}

export function useHome() {
  return useQuery({ queryKey: queryKeys.home, queryFn: () => apiGet<HomeData>('/home').then((r) => r.data) });
}

export function useSeriesEpisodes(seriesId: string, order: 'asc' | 'desc', type: ContentType = 'comic', enabled = true) {
  return useQuery({
    queryKey: queryKeys.episodes(seriesId, order, type),
    enabled,
    queryFn: () => apiGet<EpisodeSummary[]>(`/series/${seriesId}/episodes`, { order, type }).then((r) => r.data),
  });
}

/**
 * Episode with signed page URLs. URLs expire (SIGNED_URL_TTL_SECONDS, 1h by default),
 * so we treat the data as fresh for 30 minutes and refetch after that.
 */
export function useEpisode(id: string, opts: { fresh?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.episode(id),
    queryFn: () => fetchEpisode(id),
    staleTime: 30 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    // `fresh`: refetch on open even if cached, so `progress` (the account's saved position) is
    // current. Pages are cached by a stable key, so this costs one small request.
    refetchOnMount: opts.fresh ? 'always' : true,
  });
}
