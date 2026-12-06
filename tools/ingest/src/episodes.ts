import { api, type EpisodeDto, type SeriesDto } from './api';

export interface RunOptions {
  dryRun: boolean;
  force: boolean;
  publish: boolean;
}

/** One line of the final summary table. */
export interface Outcome {
  series: string;
  type: 'comic' | 'video';
  number: number;
  action: 'ingested' | 'skipped' | 'failed' | 'dry-run';
  detail: string;
  bytes: number;
  seconds: number;
}

/** Finds the series by slug or fails with a helpful message. */
export async function requireSeries(slug: string): Promise<SeriesDto> {
  const series = await api.getSeries(slug);
  if (!series) {
    throw new Error(
      `Series "${slug}" doesn't exist. Create it in the admin panel, or use "fap-ingest folder" with a series.json`,
    );
  }
  return series;
}

export async function findEpisode(seriesId: string, type: 'comic' | 'video', number: number) {
  if (!seriesId) return null; // dry run for a series that doesn't exist yet
  const list = await api.listEpisodes(seriesId, type);
  return list.find((e) => e.number === number) ?? null;
}

/** Finds or creates the episode; keeps its title and publishAt in sync with the source metadata. */
export async function ensureEpisode(
  series: SeriesDto,
  type: 'comic' | 'video',
  number: number,
  title: string,
  publishAt?: string | null,
): Promise<EpisodeDto> {
  let episode = await findEpisode(series.id, type, number);
  if (!episode) episode = await api.createEpisode({ seriesId: series.id, contentType: type, number, title });
  const patch: { title?: string; publishAt?: string | null } = {};
  if (episode.title !== title) patch.title = title;
  if (publishAt !== undefined && episode.publishStatus !== 'published') patch.publishAt = publishAt;
  if (Object.keys(patch).length) episode = await api.updateEpisode(episode.id, patch);
  return episode;
}

export async function maybePublish(episode: EpisodeDto, opts: RunOptions): Promise<string> {
  if (!opts.publish || episode.publishStatus === 'published') return episode.publishStatus;
  await api.publish(episode.id);
  return 'published';
}
