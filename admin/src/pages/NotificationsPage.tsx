import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import { notificationsApi, seriesApi } from '../api/endpoints';
import type { AdminNotification } from '../api/types';
import { Card, ErrorBox, Pager, Skeleton } from '../components/ui';
import { formatDateTime } from '../lib/format';

const TYPE_LABEL: Record<AdminNotification['type'], string> = {
  new_episode: 'New episode',
  new_series: 'New series',
  broadcast: 'Broadcast',
};

/** Push status, a broadcast form, and the history of everything sent (automatic + manual). */
export function NotificationsPage() {
  const [page, setPage] = useState(1);
  const status = useQuery({ queryKey: ['push-status'], queryFn: notificationsApi.status });
  const history = useQuery({
    queryKey: ['notifications', page],
    queryFn: () => notificationsApi.list(page),
    placeholderData: keepPreviousData,
    // Delivery counts fill in a moment after sending.
    refetchInterval: 15_000,
  });

  return (
    <>
      <div className="filter-row">
        <h1>Notifications</h1>
      </div>
      {status.data &&
        (status.data.pushEnabled ? (
          <div className="info-box">
            Push is on (Firebase Cloud Messaging). {status.data.devices} device(s) registered.
          </div>
        ) : (
          <div className="warn-box">
            Push delivery is off: set <code>FCM_SERVICE_ACCOUNT_JSON</code> on the server (see backend/README.md →
            Push notifications). Notifications still appear in the app's inbox. {status.data.devices} device(s)
            registered.
          </div>
        ))}
      <div className="two-col">
        <Card title="Sent">
          {history.error && <ErrorBox error={errorMessage(history.error)} />}
          {history.isPending ? (
            <Skeleton height={200} />
          ) : history.data?.data.length ? (
            <div style={{ opacity: history.isPlaceholderData ? 0.55 : 1 }}>
              <table className="table compact">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Type</th>
                    <th>Message</th>
                    <th className="num" title="Devices FCM accepted / rejected">
                      Delivered
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.data.map((n) => (
                    <tr key={n.id}>
                      <td className="muted nowrap">{formatDateTime(n.createdAt)}</td>
                      <td>
                        <span className={`badge ${n.type === 'broadcast' ? 'badge-featured' : 'badge-muted'}`}>{TYPE_LABEL[n.type]}</span>
                      </td>
                      <td>
                        <strong>{n.title}</strong>
                        {n.body && <div className="muted small">{n.body}</div>}
                        <div className="muted small mono">{n.url}</div>
                      </td>
                      <td className="num">
                        {n.sentCount ?? 0}
                        {n.failedCount ? <span className="error-text"> / {n.failedCount} failed</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager page={page} total={history.data.pagination.total} limit={20} onPage={setPage} />
            </div>
          ) : (
            <p className="muted">Nothing sent yet. New episodes and series are announced automatically when published.</p>
          )}
        </Card>
        <BroadcastForm />
      </div>
    </>
  );
}

function BroadcastForm() {
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [seriesId, setSeriesId] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const series = useQuery({
    queryKey: ['series', { all: true }],
    queryFn: () => seriesApi.list({ page: 1, limit: 100 }),
  });
  const send = useMutation({
    mutationFn: () => notificationsApi.broadcast({ title: title.trim(), body: body.trim(), seriesId: seriesId || undefined }),
    onSuccess: (n) => {
      setSent(n.pushEnabled ? 'Sent to the inbox and to every device.' : 'Added to everyone’s inbox (push is off).');
      setTitle('');
      setBody('');
      setSeriesId('');
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSent(null);
    if (!title.trim()) return;
    if (confirm(`Send "${title.trim()}" to every reader?`)) send.mutate();
  };

  return (
    <Card title="Send to everyone">
      <form className="form" onSubmit={submit}>
        <label>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required />
        </label>
        <label>
          Message
          <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={500} rows={3} />
        </label>
        <label>
          Opens (optional)
          <select value={seriesId} onChange={(e) => setSeriesId(e.target.value)}>
            <option value="">Home screen</option>
            {series.data?.data
              .filter((s) => s.isPublished)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
          </select>
        </label>
        <ErrorBox error={send.error ? errorMessage(send.error) : null} />
        {sent && <div className="info-box">{sent}</div>}
        <button className="primary" disabled={send.isPending || !title.trim()}>
          {send.isPending ? 'Sending…' : 'Send'}
        </button>
        <div className="hint">
          Every reader with push on gets it, including those who turned off new-episode alerts. Use sparingly.
        </div>
      </form>
    </Card>
  );
}
