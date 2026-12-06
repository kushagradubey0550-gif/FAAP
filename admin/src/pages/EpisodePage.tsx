import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { errorMessage } from '../api/client';
import { adminApi, episodesApi, isProcessing, seriesApi, uploadsApi } from '../api/endpoints';
import type { AccessType, EpisodeWithPages } from '../api/types';
import { Card, ErrorBox, ImageUploader, Skeleton, StatusBadge } from '../components/ui';
import { extractYoutubeId, uploadVideo, type VideoUploadProgress } from '../lib/directUpload';
import { formatBytes, formatDateTime, formatDuration } from '../lib/format';

export function EpisodePage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const episode = useQuery({
    queryKey: ['episode', id],
    queryFn: () => episodesApi.get(id),
    refetchInterval: (q) => (q.state.data && isProcessing(q.state.data) ? 2000 : false),
  });
  const config = useQuery({ queryKey: ['admin-config'], queryFn: adminApi.config, staleTime: Infinity });
  const series = useQuery({
    queryKey: ['series', episode.data?.seriesId],
    queryFn: () => seriesApi.get(episode.data!.seriesId),
    enabled: !!episode.data,
  });

  const sync = () => {
    void qc.invalidateQueries({ queryKey: ['episode', id] });
    void qc.invalidateQueries({ queryKey: ['storage-usage'] });
    if (episode.data) {
      void qc.invalidateQueries({ queryKey: ['episodes', episode.data.seriesId] });
      void qc.invalidateQueries({ queryKey: ['series', episode.data.seriesId] });
    }
  };

  const action = useMutation({
    mutationFn: (kind: 'publish' | 'unpublish' | 'reprocess') => episodesApi[kind](id),
    onSuccess: sync,
  });
  const remove = useMutation({
    mutationFn: () => episodesApi.remove(id),
    onSuccess: () => {
      const seriesId = episode.data?.seriesId;
      void qc.invalidateQueries({ queryKey: ['episodes', seriesId] });
      void qc.invalidateQueries({ queryKey: ['storage-usage'] });
      navigate(`/series/${seriesId}`);
    },
  });

  if (episode.isPending) return <Skeleton height={300} />;
  if (episode.error) return <ErrorBox error={errorMessage(episode.error)} />;
  const ep = episode.data;
  const isVideo = ep.contentType === 'video';
  const ready = ep.processingStatus === 'ready';

  return (
    <>
      <Link to={`/series/${ep.seriesId}`} className="back">
        ← Back to {series.data?.title ?? 'series'}
      </Link>
      <div className="two-col">
        <Card
          title={`${isVideo ? 'Video' : 'Comic'} ${ep.number}: ${ep.title}`}
          actions={
            <>
              <StatusBadge status={ep.processingStatus} />
              <StatusBadge status={ep.publishStatus} />
              {ep.publishStatus === 'published' ? (
                <button onClick={() => action.mutate('unpublish')} disabled={action.isPending}>
                  Unpublish
                </button>
              ) : (
                <button
                  className="primary"
                  onClick={() => action.mutate('publish')}
                  disabled={action.isPending || !ready}
                  title={ready ? '' : isVideo ? 'Add the video first' : 'Upload and process a PDF first'}
                >
                  Publish
                </button>
              )}
            </>
          }
        >
          <ErrorBox error={action.error ? errorMessage(action.error) : null} />
          {ep.publishStatus !== 'published' && <ScheduleControl episode={ep} ready={ready} onSaved={sync} />}
          <EpisodeDetailsForm episode={ep} onSaved={sync} />
          <div className="meta-line">
            Storage: <strong>{ep.storageBytes ? formatBytes(ep.storageBytes) : '—'}</strong>
            {ep.video && (
              <>
                {' · '}
                {formatDuration(ep.video.durationSec)} · {ep.video.width}×{ep.video.height} ·{' '}
                {ep.video.source === 'youtube' ? 'YouTube' : 'stored video'}
              </>
            )}
          </div>
        </Card>
        <Card title="Thumbnail">
          <ImageUploader
            label="Episode thumbnail"
            url={ep.thumbnailUrl}
            aspect="16 / 9"
            hint={
              isVideo
                ? 'Optional: taken from the video at 10% when you upload it'
                : "Optional: generated from page 1 if you don't upload one"
            }
            onUpload={async (f) => {
              await episodesApi.uploadThumbnail(id, f);
              sync();
            }}
          />
        </Card>
      </div>

      {isVideo ? (
        <VideoCard episode={ep} directUploads={config.data?.directUploads ?? false} onChanged={sync} />
      ) : (
        <>
          <Card title="PDF">
            {config.data && !config.data.serverPdfProcessing ? (
              <div className="info-box">
                Server-side PDF conversion is off on this server. Convert and upload comics with the ingest CLI on your
                PC:
                <pre className="code">{`npm run ingest -- comic --series ${series.data?.slug ?? '<slug>'} --episode ${ep.number} --file ep.pdf`}</pre>
              </div>
            ) : (
              <>
                <PdfUpload episodeId={id} disabled={isProcessing(ep)} onUploaded={sync} />
                <div className="hint" style={{ marginTop: 8 }}>
                  For small PDFs. Bulk uploads go through the ingest CLI, which converts on your PC.
                </div>
              </>
            )}
            {ep.processingStatus === 'failed' && (
              <div className="error-box">
                Processing failed: {ep.errorMessage}
                {config.data?.serverPdfProcessing && (
                  <button className="small-btn" onClick={() => action.mutate('reprocess')} disabled={action.isPending}>
                    Retry
                  </button>
                )}
              </div>
            )}
            {isProcessing(ep) && (
              <div className="processing-note">
                <span className="spinner" /> Converting PDF to pages… this page updates automatically.
              </div>
            )}
          </Card>
          <Card
            title={`Pages (${ep.pages.length})`}
            actions={
              ready &&
              config.data?.serverPdfProcessing && (
                <button onClick={() => action.mutate('reprocess')} disabled={action.isPending}>
                  Reprocess PDF
                </button>
              )
            }
          >
            <PageGrid episode={ep} />
          </Card>
        </>
      )}

      <Card title="Danger zone">
        <ErrorBox error={remove.error ? errorMessage(remove.error) : null} />
        <button
          className="danger"
          disabled={remove.isPending}
          onClick={() =>
            confirm(`Delete this episode and all its ${isVideo ? 'video files' : 'pages'}?`) && remove.mutate()
          }
        >
          Delete episode
        </button>
      </Card>
    </>
  );
}

// ── Video ────────────────────────────────────────────────────────────────────

function VideoCard(props: { episode: EpisodeWithPages; directUploads: boolean; onChanged: () => void }) {
  const ep = props.episode;
  const [tab, setTab] = useState<'upload' | 'youtube'>(ep.video?.source === 'youtube' ? 'youtube' : 'upload');

  return (
    <Card
      title="Video"
      actions={
        <div className="tabs">
          <button className={tab === 'upload' ? 'tab active' : 'tab'} onClick={() => setTab('upload')}>
            Upload MP4
          </button>
          <button className={tab === 'youtube' ? 'tab active' : 'tab'} onClick={() => setTab('youtube')}>
            YouTube
          </button>
        </div>
      }
    >
      <VideoPreview episode={ep} />
      {tab === 'upload' ? (
        props.directUploads ? (
          <VideoUpload episode={ep} onUploaded={props.onChanged} />
        ) : (
          <div className="info-box">Direct uploads need the server on S3 storage (STORAGE_DRIVER=s3).</div>
        )
      ) : (
        <YoutubeForm episode={ep} onSaved={props.onChanged} />
      )}
    </Card>
  );
}

function VideoPreview({ episode }: { episode: EpisodeWithPages }) {
  const p = episode.playback;
  if (!p) return <p className="empty">No video yet: upload an MP4 or link a YouTube video.</p>;
  if (p.source === 'youtube') {
    return (
      <div className="video-frame">
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${p.youtubeId}`}
          title="YouTube preview"
          allow="encrypted-media; picture-in-picture"
          allowFullScreen
        />
      </div>
    );
  }
  return (
    <div className="video-frame">
      <video src={p.streamUrl} controls preload="metadata" />
    </div>
  );
}

const PHASE_LABEL: Record<VideoUploadProgress['phase'], string> = {
  checking: 'Checking video…',
  uploading: 'Uploading',
  thumbnail: 'Creating thumbnail…',
  finishing: 'Finishing…',
};

function VideoUpload({ episode, onUploaded }: { episode: EpisodeWithPages; onUploaded: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<VideoUploadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > 300 * 1024 * 1024) {
      const okToContinue = confirm(
        `This file is ${formatBytes(file.size)}. Large or uncompressed videos should go through the ingest CLI, which compresses them to 720p first. Upload anyway?`,
      );
      if (!okToContinue) return;
    }
    setError(null);
    controller.current = new AbortController();
    try {
      await uploadVideo({ episode, file, onProgress: setProgress, signal: controller.current.signal });
      onUploaded();
    } catch (e) {
      setError((e as Error).name === 'AbortError' ? 'Upload cancelled' : errorMessage(e));
    } finally {
      setProgress(null);
      controller.current = null;
      if (input.current) input.current.value = '';
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (!progress) void upload(e.dataTransfer.files[0]);
  }

  const pct = progress ? Math.round((progress.loaded / Math.max(1, progress.total)) * 100) : 0;
  return (
    <div style={{ marginTop: 16 }}>
      <div
        className={`dropzone ${dragOver ? 'over' : ''} ${progress ? 'disabled' : ''}`}
        onClick={() => !progress && input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setDragOver(true))}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        {progress ? (
          <>
            <div>
              {PHASE_LABEL[progress.phase]}
              {progress.phase === 'uploading' &&
                ` ${pct}% (${formatBytes(progress.loaded)} / ${formatBytes(progress.total)})`}
            </div>
            <div className="progress">
              <div style={{ width: `${pct}%` }} />
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                controller.current?.abort();
              }}
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <strong>Drop an MP4 here or click to choose</strong>
            <div className="hint">
              Uploaded straight to storage. Use an H.264/AAC MP4 that's already compressed; the ingest CLI does this for
              you.
            </div>
          </>
        )}
      </div>
      <ErrorBox error={error} />
      <input ref={input} type="file" accept="video/mp4,.mp4" hidden onChange={(e) => upload(e.target.files?.[0])} />
    </div>
  );
}

function YoutubeForm({ episode, onSaved }: { episode: EpisodeWithPages; onSaved: () => void }) {
  const current = episode.playback?.source === 'youtube' ? (episode.playback.youtubeId ?? '') : '';
  const [value, setValue] = useState(current);
  const [minutes, setMinutes] = useState(
    episode.video?.durationSec ? String(Math.round(episode.video.durationSec / 60)) : '',
  );
  const id = extractYoutubeId(value);
  const save = useMutation({
    mutationFn: () =>
      uploadsApi.complete({
        episodeId: episode.id,
        video: { source: 'youtube', youtube: id, durationSec: minutes ? Number(minutes) * 60 : 0 },
      }),
    onSuccess: onSaved,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (id) save.mutate();
  }

  return (
    <form className="form" onSubmit={submit} style={{ marginTop: 16 }}>
      <label>
        YouTube video ID or URL <span className="hint">set the video to Unlisted on YouTube</span>
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://youtu.be/…" required />
      </label>
      {value && !id && (
        <div className="error-text small">That doesn't look like a YouTube video link or 11-character ID.</div>
      )}
      {id && <div className="hint">Video ID: {id}</div>}
      <label>
        Duration in minutes <span className="hint">optional, shown in the app</span>
        <input type="number" min={0} className="narrow" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
      </label>
      {episode.video?.source === 'r2' && (
        <div className="warn-box">
          Saving a YouTube link deletes this episode's stored video file and frees its storage.
        </div>
      )}
      <ErrorBox error={save.error ? errorMessage(save.error) : null} />
      <div className="row">
        <button type="submit" className="primary" disabled={!id || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save YouTube video'}
        </button>
        {save.isSuccess && <span className="ok-text">Saved ✓</span>}
      </div>
    </form>
  );
}

// ── Shared ───────────────────────────────────────────────────────────────────

function EpisodeDetailsForm({ episode, onSaved }: { episode: EpisodeWithPages; onSaved: () => void }) {
  const [title, setTitle] = useState(episode.title);
  const [number, setNumber] = useState(String(episode.number));
  const [accessType, setAccessType] = useState<AccessType>(episode.accessType);
  const save = useMutation({
    mutationFn: () => episodesApi.update(episode.id, { title, number: Number(number), accessType }),
    onSuccess: onSaved,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <form className="form" onSubmit={submit}>
      <div className="grid-3">
        <label>
          Number
          <input type="number" min={0} step="any" value={number} onChange={(e) => setNumber(e.target.value)} required />
        </label>
        <label style={{ gridColumn: 'span 2' }}>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
        </label>
      </div>
      <label>
        Access type <span className="hint">monetization is off, so every episode is free for now</span>
        <select value={accessType} onChange={(e) => setAccessType(e.target.value as AccessType)}>
          <option value="free">Free</option>
          <option value="premium">Premium</option>
          <option value="coins">Coins</option>
        </select>
      </label>
      <ErrorBox error={save.error ? errorMessage(save.error) : null} />
      <div className="row">
        <button type="submit" className="primary" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        {save.isSuccess && <span className="ok-text">Saved ✓</span>}
      </div>
    </form>
  );
}

function PdfUpload(props: { episodeId: string; disabled: boolean; onUploaded: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('Please choose a .pdf file');
      return;
    }
    setError(null);
    setProgress(0);
    try {
      await episodesApi.uploadPdf(props.episodeId, file, setProgress);
      props.onUploaded();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
      if (input.current) input.current.value = '';
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (!props.disabled) void upload(e.dataTransfer.files[0]);
  }

  const uploading = progress !== null;
  return (
    <div>
      <div
        className={`dropzone ${dragOver ? 'over' : ''} ${props.disabled || uploading ? 'disabled' : ''}`}
        onClick={() => !props.disabled && !uploading && input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setDragOver(true))}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        {uploading ? (
          <>
            <div>Uploading… {Math.round(progress * 100)}%</div>
            <div className="progress">
              <div style={{ width: `${progress * 100}%` }} />
            </div>
          </>
        ) : (
          <>
            <strong>Drop a PDF here or click to choose</strong>
            <div className="hint">Uploading a new PDF replaces all pages of this episode.</div>
          </>
        )}
      </div>
      <ErrorBox error={error} />
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => upload(e.target.files?.[0])}
      />
    </div>
  );
}

function PageGrid({ episode }: { episode: EpisodeWithPages }) {
  if (episode.pages.length === 0) return <p className="empty">No pages yet.</p>;
  return (
    <div className="page-grid">
      {episode.pages.map((p) => (
        <a key={p.cacheKey} href={p.url} target="_blank" rel="noreferrer" className="page-tile">
          <img src={p.thumbUrl} alt={`Page ${p.number}`} loading="lazy" />
          <span>
            {p.number} · {p.width}×{p.height}
          </span>
        </a>
      ))}
    </div>
  );
}

/** "YYYY-MM-DDTHH:mm" in local time, for <input type="datetime-local">. */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Schedule publishing: the server's scheduler (and the cron endpoint) publishes it at that time. */
function ScheduleControl({ episode, ready, onSaved }: { episode: EpisodeWithPages; ready: boolean; onSaved: () => void }) {
  const scheduledAt = episode.publishAt ? new Date(episode.publishAt) : null;
  // Captured once when the control mounts (render must stay pure); the server re-checks on save.
  const [now] = useState(() => Date.now());
  const [value, setValue] = useState(() => toLocalInput(scheduledAt ?? new Date(now + 24 * 3600_000)));
  const save = useMutation({
    mutationFn: (publishAt: string | null) => episodesApi.update(episode.id, { publishAt }),
    onSuccess: onSaved,
  });
  const when = value ? new Date(value) : null;
  const inFuture = !!when && when.getTime() > now + 60_000;

  return (
    <div className="schedule-box">
      {scheduledAt ? (
        <div className="row">
          <span>
            Publishes automatically on <strong>{formatDateTime(scheduledAt.toISOString())}</strong>
            {!ready && <span className="error-text"> — not processed yet; it will wait until it is.</span>}
          </span>
          <div className="spacer" />
          <button className="small-btn" onClick={() => save.mutate(null)} disabled={save.isPending}>
            Cancel schedule
          </button>
        </div>
      ) : (
        <div className="row">
          <span className="muted">Schedule for</span>
          <input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} min={toLocalInput(new Date(now))} />
          <button
            className="small-btn"
            disabled={!inFuture || save.isPending}
            title={inFuture ? '' : 'Pick a time in the future'}
            onClick={() => when && save.mutate(when.toISOString())}
          >
            Schedule
          </button>
          <span className="hint">Your local time. Followers get a notification when it goes live.</span>
        </div>
      )}
      <ErrorBox error={save.error ? errorMessage(save.error) : null} />
    </div>
  );
}
