import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { errorMessage } from '../api/client';
import { episodesApi, isProcessing, seriesApi } from '../api/endpoints';
import type { AccessType, ContentType, Episode } from '../api/types';
import { formatBytes, formatDuration } from '../lib/format';
import { SeriesForm } from '../components/SeriesForm';
import { Card, ErrorBox, ImageUploader, Skeleton, StatusBadge } from '../components/ui';

export function SeriesDetailPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const series = useQuery({ queryKey: ['series', id], queryFn: () => seriesApi.get(id) });
  const [filter, setFilter] = useState<'all' | ContentType>('all');
  const episodes = useQuery({
    queryKey: ['episodes', id],
    queryFn: () => episodesApi.list(id),
    // Poll while any PDF is still being converted.
    refetchInterval: (q) => (q.state.data?.some(isProcessing) ? 2000 : false),
  });

  const remove = useMutation({
    mutationFn: () => seriesApi.remove(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['series'] });
      navigate('/series');
    },
  });

  const refreshSeries = (data: unknown) => {
    qc.setQueryData(['series', id], data);
    void qc.invalidateQueries({ queryKey: ['series'], exact: false });
  };

  if (series.isPending) return <Skeleton height={300} />;
  if (series.error) return <ErrorBox error={errorMessage(series.error)} />;
  const s = series.data;

  return (
    <>
      <Link to="/series" className="back">
        ← All series
      </Link>
      <div className="two-col">
        <Card
          title={s.title}
          actions={
            <>
              <span className="muted small">/{s.slug}</span>
              {/* Read-only: maintained by the server from published, ready episodes. */}
              <span
                className={`badge ${s.hasComics ? 'badge-published' : 'badge-muted'}`}
                title="Set automatically: true when the series has a published comic episode"
              >
                {s.hasComics ? '✓' : '✗'} Comics
              </span>
              <span
                className={`badge ${s.hasVideos ? 'badge-published' : 'badge-muted'}`}
                title="Set automatically: true when the series has a published video episode"
              >
                {s.hasVideos ? '✓' : '✗'} Videos
              </span>
            </>
          }
        >
          <SeriesForm
            key={s.id}
            initial={s}
            submitLabel="Save changes"
            onSubmit={async (input) => refreshSeries(await seriesApi.update(id, input))}
          />
        </Card>
        <Card title="Artwork">
          <div className="artwork">
            <ImageUploader
              label="Cover"
              url={s.coverUrl}
              aspect="2 / 3"
              hint="Portrait, saved as 600×900 WebP"
              onUpload={async (f) => refreshSeries(await seriesApi.uploadImage(id, 'cover', f))}
            />
            <ImageUploader
              label="Banner"
              url={s.bannerUrl}
              aspect="16 / 9"
              hint="Landscape, saved as 1600×900 WebP"
              onUpload={async (f) => refreshSeries(await seriesApi.uploadImage(id, 'banner', f))}
            />
          </div>
        </Card>
      </div>

      <Card
        title={`Episodes (${episodes.data?.length ?? 0})`}
        actions={
          <div className="tabs">
            {(['all', 'comic', 'video'] as const).map((f) => (
              <button key={f} className={filter === f ? 'tab active' : 'tab'} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'comic' ? 'Comics' : 'Videos'}
              </button>
            ))}
          </div>
        }
      >
        <NewEpisodeForm
          // Remount when the filter changes so the type follows it (Videos tab → new video).
          key={filter}
          seriesId={id}
          episodes={episodes.data ?? []}
          defaultType={filter === 'video' ? 'video' : 'comic'}
          onCreated={(epId) => navigate(`/episodes/${epId}`)}
        />
        <ErrorBox error={episodes.error ? errorMessage(episodes.error) : null} />
        {episodes.isPending ? (
          <Skeleton height={120} />
        ) : (
          <EpisodeTable episodes={(episodes.data ?? []).filter((e) => filter === 'all' || e.contentType === filter)} />
        )}
      </Card>

      <Card title="Danger zone">
        <ErrorBox error={remove.error ? errorMessage(remove.error) : null} />
        <button
          className="danger"
          disabled={remove.isPending}
          onClick={() => {
            if (confirm(`Delete "${s.title}" and ALL its episodes and files? This cannot be undone.`)) remove.mutate();
          }}
        >
          Delete series
        </button>
      </Card>
    </>
  );
}

function EpisodeTable({ episodes }: { episodes: Episode[] }) {
  if (episodes.length === 0) return <p className="empty">No episodes yet.</p>;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>#</th>
          <th>Type</th>
          <th />
          <th>Title</th>
          <th>Content</th>
          <th className="num">Size</th>
          <th>Processing</th>
          <th>Publish</th>
        </tr>
      </thead>
      <tbody>
        {episodes.map((e) => (
          <tr key={e.id}>
            <td className="strong">{e.number}</td>
            <td>
              <span className={`badge type-${e.contentType}`}>{e.contentType}</span>
            </td>
            <td className="thumb-cell">
              {e.thumbnailUrl ? <img src={e.thumbnailUrl} alt="" className="ep-thumb" /> : <div className="ep-thumb" />}
            </td>
            <td>
              <Link to={`/episodes/${e.id}`} className="strong">
                {e.title}
              </Link>
              {e.errorMessage && <div className="error-text small">{e.errorMessage}</div>}
            </td>
            <td className="small">
              {e.contentType === 'comic'
                ? e.pageCount
                  ? `${e.pageCount} pages`
                  : '—'
                : e.video
                  ? `${formatDuration(e.video.durationSec)} · ${e.video.source === 'youtube' ? 'YouTube' : `${e.video.height}p`}`
                  : '—'}
            </td>
            <td className="num small">{e.storageBytes ? formatBytes(e.storageBytes) : '—'}</td>
            <td>
              <StatusBadge status={e.processingStatus} />
            </td>
            <td>
              <StatusBadge status={e.publishStatus} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NewEpisodeForm(props: {
  seriesId: string;
  episodes: Episode[];
  defaultType: ContentType;
  onCreated: (id: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [number, setNumber] = useState<string>('');
  const [contentType, setContentType] = useState<ContentType>(props.defaultType);
  const [accessType, setAccessType] = useState<AccessType>('free');
  // Comics and videos are numbered separately.
  const nextNumber =
    Math.max(0, ...props.episodes.filter((e) => e.contentType === contentType).map((e) => e.number)) + 1;
  const create = useMutation({
    mutationFn: () =>
      episodesApi.create(props.seriesId, {
        title,
        contentType,
        accessType,
        number: number === '' ? undefined : Number(number),
      }),
    onSuccess: (ep) => props.onCreated(ep.id),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <select value={contentType} onChange={(e) => setContentType(e.target.value as ContentType)} title="Episode type">
        <option value="comic">Comic</option>
        <option value="video">Video</option>
      </select>
      <input
        type="number"
        min={0}
        step="any"
        className="narrow"
        placeholder={String(nextNumber)}
        value={number}
        onChange={(e) => setNumber(e.target.value)}
        title="Episode number (defaults to the next one of this type)"
      />
      <input placeholder="New episode title" value={title} onChange={(e) => setTitle(e.target.value)} required />
      <select value={accessType} onChange={(e) => setAccessType(e.target.value as AccessType)} title="Access type">
        <option value="free">Free</option>
        <option value="premium">Premium</option>
        <option value="coins">Coins</option>
      </select>
      <button type="submit" className="primary" disabled={create.isPending}>
        + Add {contentType}
      </button>
      <ErrorBox error={create.error ? errorMessage(create.error) : null} />
    </form>
  );
}
