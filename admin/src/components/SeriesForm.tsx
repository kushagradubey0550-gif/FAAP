import { useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import type { SeriesInput } from '../api/types';
import { ErrorBox } from './ui';

const EMPTY: SeriesInput = {
  title: '',
  description: '',
  genres: [],
  status: 'ongoing',
  readingMode: 'vertical',
  readingDirection: 'ltr',
  isFeatured: false,
  isPublished: false,
  isMature: false,
};

export function SeriesForm(props: {
  initial?: SeriesInput;
  submitLabel: string;
  onSubmit: (input: SeriesInput) => Promise<unknown>;
}) {
  const [form, setForm] = useState<SeriesInput>(props.initial ?? EMPTY);
  const [genresText, setGenresText] = useState((props.initial?.genres ?? []).join(', '));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof SeriesInput>(key: K, value: SeriesInput[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const genres = genresText
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean);
      await props.onSubmit({ ...form, genres });
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <label>
        Title
        <input value={form.title} onChange={(e) => set('title', e.target.value)} required maxLength={200} />
      </label>
      <label>
        Description
        <textarea
          rows={4}
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
          maxLength={5000}
        />
      </label>
      <label>
        Genres <span className="hint">comma-separated, e.g. Action, Fantasy</span>
        <input value={genresText} onChange={(e) => (setGenresText(e.target.value), setSaved(false))} />
      </label>
      <div className="grid-3">
        <label>
          Status
          <select value={form.status} onChange={(e) => set('status', e.target.value as SeriesInput['status'])}>
            <option value="ongoing">Ongoing</option>
            <option value="completed">Completed</option>
            <option value="hiatus">Hiatus</option>
          </select>
        </label>
        <label>
          Default reading mode
          <select
            value={form.readingMode}
            onChange={(e) => set('readingMode', e.target.value as SeriesInput['readingMode'])}
          >
            <option value="vertical">Vertical scroll (webtoon)</option>
            <option value="horizontal">Horizontal pages</option>
          </select>
        </label>
        <label>
          Reading direction
          <select
            value={form.readingDirection}
            onChange={(e) => set('readingDirection', e.target.value as SeriesInput['readingDirection'])}
          >
            <option value="ltr">Left → right (western)</option>
            <option value="rtl">Right → left (manga)</option>
          </select>
        </label>
      </div>
      <div className="row">
        <label className="check">
          <input type="checkbox" checked={form.isPublished} onChange={(e) => set('isPublished', e.target.checked)} />
          Published (visible in the app)
        </label>
        <label className="check">
          <input type="checkbox" checked={form.isFeatured} onChange={(e) => set('isFeatured', e.target.checked)} />
          Featured
        </label>
        <label className="check">
          <input type="checkbox" checked={form.isMature} onChange={(e) => set('isMature', e.target.checked)} />
          Mature (18+)
        </label>
      </div>
      {form.isMature && (
        <p className="hint">
          Hidden from guests, readers under 18 and readers who haven't turned on "Show mature content". Covers are
          blurred in the app until the reader taps to confirm, and share links don't show the title or cover.
        </p>
      )}
      <ErrorBox error={error} />
      <div className="row">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Saving…' : props.submitLabel}
        </button>
        {saved && <span className="ok-text">Saved ✓</span>}
      </div>
    </form>
  );
}
