import { useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../api/client';
import type { ProcessingStatus, PublishStatus } from '../api/types';

const STATUS_LABEL: Record<ProcessingStatus | PublishStatus, string> = {
  uploaded: 'Uploaded',
  processing: 'Processing…',
  ready: 'Ready',
  failed: 'Failed',
  draft: 'Draft',
  scheduled: 'Scheduled',
  published: 'Published',
};

export function StatusBadge({ status }: { status: ProcessingStatus | PublishStatus | null }) {
  if (!status) return <span className="badge badge-muted">No PDF</span>;
  return <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>;
}

export function ErrorBox({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return <div className="error-box">{error}</div>;
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-header">
          {title && <h2>{title}</h2>}
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Skeleton({ height = 16, width = '100%' }: { height?: number; width?: number | string }) {
  return <div className="skeleton" style={{ height, width }} />;
}

/** Shows the current image and uploads a replacement when a file is picked. */
export function ImageUploader(props: {
  label: string;
  url: string | null;
  aspect: string; // CSS aspect-ratio, e.g. "2 / 3"
  hint: string;
  onUpload: (file: File) => Promise<unknown>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await props.onUpload(file);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="image-uploader">
      <div className="label">{props.label}</div>
      <button
        type="button"
        className="image-slot"
        style={{ aspectRatio: props.aspect }}
        onClick={() => input.current?.click()}
        disabled={busy}
      >
        {props.url ? <img src={props.url} alt={props.label} /> : <span>Click to upload</span>}
        {busy && <span className="image-busy">Uploading…</span>}
      </button>
      <div className="hint">{props.hint}</div>
      <ErrorBox error={error} />
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => onPick(e.target.files?.[0])} />
    </div>
  );
}

/** Previous / next page controls; renders nothing for a single page. */
export function Pager({ page, total, limit, onPage }: { page: number; total: number; limit: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return null;
  return (
    <div className="row pager">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ← Prev
      </button>
      <span className="muted">
        Page {page} of {pages}
      </span>
      <button disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next →
      </button>
    </div>
  );
}
