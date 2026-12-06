import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import { pagesApi } from '../api/endpoints';
import type { PageKey, StaticPage } from '../api/types';
import { Card, ErrorBox, Skeleton } from '../components/ui';
import { API_URL } from '../config';
import { formatDateTime } from '../lib/format';

const TABS: { key: PageKey; label: string }[] = [
  { key: 'about', label: 'About' },
  { key: 'contact', label: 'Contact' },
  { key: 'terms', label: 'Terms of Use' },
  { key: 'privacy', label: 'Privacy Policy' },
];

/** Public web copy of a page, e.g. the privacy-policy URL for the Play Store listing. */
const publicUrl = (key: PageKey) => `${API_URL.replace(/\/api$/, '')}/p/${key}`;

/** About, Contact, Terms and Privacy: shown in the app (Profile) and on the public web pages. */
export function PagesPage() {
  const [tab, setTab] = useState<PageKey>('about');
  const [dirty, setDirty] = useState(false);
  // Lives here because the editor re-mounts after each save.
  const [notice, setNotice] = useState<string | null>(null);
  const pages = useQuery({ queryKey: ['pages'], queryFn: pagesApi.list });
  const page = pages.data?.find((p) => p.key === tab);

  const switchTo = (key: PageKey) => {
    if (key === tab) return;
    if (dirty && !confirm('Discard your unsaved changes?')) return;
    setDirty(false);
    setNotice(null);
    setTab(key);
  };

  return (
    <>
      <div className="filter-row">
        <h1>Pages</h1>
        <div className="tabs" role="tablist" aria-label="Page">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              className={tab === t.key ? 'tab active' : 'tab'}
              onClick={() => switchTo(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {pages.error && <ErrorBox error={errorMessage(pages.error)} />}
      {pages.isPending ? (
        <Card>
          <Skeleton height={320} />
        </Card>
      ) : page ? (
        // Re-keyed when the saved version changes, so the form starts from what's on the server.
        <PageEditor
          key={`${page.key}:${page.updatedAt ?? 'default'}`}
          page={page}
          notice={notice}
          onEdit={() => {
            setDirty(true);
            setNotice(null);
          }}
          onSaved={(message) => {
            setDirty(false);
            setNotice(message);
          }}
        />
      ) : null}
    </>
  );
}

function PageEditor(props: {
  page: StaticPage;
  notice: string | null;
  onEdit: () => void;
  onSaved: (message: string) => void;
}) {
  const { page, notice, onEdit, onSaved } = props;
  const qc = useQueryClient();
  const [title, setTitle] = useState(page.title);
  const [body, setBody] = useState(page.body);
  const [email, setEmail] = useState(page.contactEmail ?? '');
  const isContact = page.key === 'contact';
  const dirty = title !== page.title || body !== page.body || (isContact && email !== (page.contactEmail ?? ''));

  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      onEdit();
    };
  const done = (fresh: StaticPage, message: string) => {
    onSaved(message);
    qc.setQueryData<StaticPage[]>(['pages'], (old) => old?.map((p) => (p.key === fresh.key ? fresh : p)));
  };

  const save = useMutation({
    mutationFn: () =>
      pagesApi.save(page.key, { title: title.trim(), body, ...(isContact ? { contactEmail: email.trim() } : {}) }),
    onSuccess: (p) =>
      done(p, 'Saved. Readers see the new text within an hour, or right away if they pull down to refresh the page.'),
  });
  const reset = useMutation({
    mutationFn: () => pagesApi.reset(page.key),
    onSuccess: (p) => done(p, 'Back to the built-in text.'),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !dirty) return;
    save.mutate();
  };
  const restore = () => {
    if (confirm(`Replace "${page.title}" with the built-in default text? Your edits will be lost.`)) reset.mutate();
  };

  return (
    <div className="two-col">
      <Card
        title={page.title}
        actions={
          <a className="button ghost small-btn" href={publicUrl(page.key)} target="_blank" rel="noreferrer">
            Open public page ↗
          </a>
        }
      >
        <form className="form" onSubmit={submit}>
          <p className="muted small">
            {page.updatedAt
              ? `Last saved ${formatDateTime(page.updatedAt)}.`
              : 'Built-in default text (not edited yet).'}
          </p>
          <label>
            Title
            <input value={title} maxLength={120} required onChange={(e) => edit(setTitle)(e.target.value)} />
          </label>
          {isContact && (
            <label>
              Feedback email
              <input
                type="email"
                value={email}
                maxLength={200}
                placeholder="support@example.com"
                onChange={(e) => edit(setEmail)(e.target.value)}
              />
              <span className="hint">
                "Send feedback" in the app opens an email to this address with the app version and phone model filled
                in. Leave it empty to hide the button.
              </span>
            </label>
          )}
          <label>
            Text
            <textarea
              className="mono"
              value={body}
              rows={22}
              maxLength={50_000}
              onChange={(e) => edit(setBody)(e.target.value)}
            />
          </label>
          <ErrorBox error={save.error ? errorMessage(save.error) : reset.error ? errorMessage(reset.error) : null} />
          {notice && !dirty && <div className="info-box">{notice}</div>}
          <div className="row">
            <button className="primary" disabled={save.isPending || !dirty || !title.trim()}>
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
            {dirty && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setTitle(page.title);
                  setBody(page.body);
                  setEmail(page.contactEmail ?? '');
                  onSaved('');
                }}
              >
                Discard changes
              </button>
            )}
            <div className="spacer" />
            {page.updatedAt && (
              <button type="button" className="ghost" disabled={reset.isPending} onClick={restore}>
                {reset.isPending ? 'Resetting…' : 'Reset to default'}
              </button>
            )}
          </div>
        </form>
      </Card>
      <Card title="Formatting">
        <table className="table compact">
          <tbody>
            <tr>
              <td className="mono nowrap"># Heading</td>
              <td>Large heading (## and ### for smaller ones)</td>
            </tr>
            <tr>
              <td className="mono nowrap">- item</td>
              <td>Bulleted list item (* works too)</td>
            </tr>
            <tr>
              <td className="mono nowrap">**bold**</td>
              <td>Bold text</td>
            </tr>
            <tr>
              <td className="mono nowrap">https://…</td>
              <td>Web addresses and emails become links</td>
            </tr>
            <tr>
              <td className="mono nowrap">(empty line)</td>
              <td>Starts a new paragraph</td>
            </tr>
          </tbody>
        </table>
        <p className="hint">
          {page.key === 'privacy'
            ? 'Use the public page link as the privacy policy URL in the Google Play Console.'
            : page.key === 'terms'
              ? 'The default Terms are a starting point, not legal advice. Have them reviewed before launch.'
              : 'Readers see this page under Profile in the app.'}
        </p>
      </Card>
    </div>
  );
}
