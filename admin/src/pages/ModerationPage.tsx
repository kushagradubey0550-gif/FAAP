import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../api/client';
import { moderationApi } from '../api/endpoints';
import type { AdminComment, ReportGroup, ReportReason } from '../api/types';
import { Card, ErrorBox, Pager, Skeleton } from '../components/ui';
import { timeAgo } from '../lib/format';

const LIMIT = 20;
const REASON: Record<ReportReason, string> = { spam: 'Spam', abuse: 'Abuse', spoiler: 'Spoiler', other: 'Other' };

/** Reported comments (queue) and a searchable list of all comments. */
export function ModerationPage() {
  const [tab, setTab] = useState<'reports' | 'comments'>('reports');
  return (
    <>
      <div className="filter-row">
        <h1>Moderation</h1>
        <div className="spacer" />
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'reports'} className={`tab ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}>
            Reports
          </button>
          <button role="tab" aria-selected={tab === 'comments'} className={`tab ${tab === 'comments' ? 'active' : ''}`} onClick={() => setTab('comments')}>
            All comments
          </button>
        </div>
      </div>
      {tab === 'reports' ? <ReportsQueue /> : <CommentsList />}
    </>
  );
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['reports'] });
    void qc.invalidateQueries({ queryKey: ['admin-comments'] });
    void qc.invalidateQueries({ queryKey: ['stats'] });
    void qc.invalidateQueries({ queryKey: ['admin-users'] });
  };
}

function ReportsQueue() {
  const [status, setStatus] = useState<'open' | 'resolved' | 'dismissed'>('open');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['reports', status, page],
    queryFn: () => moderationApi.reports({ status, page, limit: LIMIT }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <div className="row">
        {(['open', 'resolved', 'dismissed'] as const).map((s) => (
          <button
            key={s}
            className={`chip ${status === s ? 'active' : ''}`}
            onClick={() => {
              setStatus(s);
              setPage(1);
            }}
          >
            {s === 'open' ? 'Open' : s === 'resolved' ? 'Resolved' : 'Dismissed'}
          </button>
        ))}
        <span className="muted small">
          A comment is hidden automatically once enough readers report it (COMMENT_AUTO_HIDE_REPORTS, default 3).
        </span>
      </div>
      {q.error && <ErrorBox error={errorMessage(q.error)} />}
      {q.isPending ? (
        <Skeleton height={200} />
      ) : q.data?.data.length ? (
        <div className="stack-lg" style={{ opacity: q.isPlaceholderData ? 0.55 : 1 }}>
          {q.data.data.map((g) => (
            <ReportCard key={g.comment.id} group={g} open={status === 'open'} />
          ))}
          <Pager page={page} total={q.data.pagination.total} limit={LIMIT} onPage={setPage} />
        </div>
      ) : (
        <Card>
          <p className="muted" style={{ margin: 0 }}>
            {status === 'open' ? 'No open reports. 🎉' : 'Nothing here yet.'}
          </p>
        </Card>
      )}
    </>
  );
}

function ReportCard({ group, open }: { group: ReportGroup; open: boolean }) {
  const invalidate = useInvalidate();
  const [ban, setBan] = useState(false);
  const c = group.comment;
  const act = useMutation({
    mutationFn: (action: 'dismiss' | 'hide' | 'delete') => moderationApi.resolve(c.id, action, ban),
    onSuccess: invalidate,
  });
  const counts = group.reports.reduce<Record<string, number>>((m, r) => ({ ...m, [r.reason]: (m[r.reason] ?? 0) + 1 }), {});

  return (
    <section className="card report-card">
      <CommentHeader c={c} />
      <blockquote className="comment-text">{c.text}</blockquote>
      <div className="row small">
        <strong>
          {group.reports.length} report{group.reports.length === 1 ? '' : 's'}
        </strong>
        {Object.entries(counts).map(([reason, n]) => (
          <span key={reason} className="badge badge-muted">
            {REASON[reason as ReportReason]} × {n}
          </span>
        ))}
        {c.isHidden && <span className="badge badge-failed">Hidden</span>}
        {c.authorBanned && <span className="badge badge-failed">Author banned</span>}
      </div>
      <details className="report-details">
        <summary className="muted small">Who reported it</summary>
        <ul>
          {group.reports.map((r) => (
            <li key={r.id} className="small">
              <strong>{r.reporter}</strong> · {REASON[r.reason]} · {timeAgo(r.createdAt)}
              {r.note && <span className="muted"> — “{r.note}”</span>}
              {r.action && <span className="muted"> ({r.action})</span>}
            </li>
          ))}
        </ul>
      </details>
      {open && (
        <div className="row report-actions">
          <button onClick={() => act.mutate('dismiss')} disabled={act.isPending} title="Keep the comment (and show it again if it was auto-hidden)">
            Dismiss (keep)
          </button>
          <button onClick={() => act.mutate('hide')} disabled={act.isPending}>
            Hide
          </button>
          <button className="danger" onClick={() => act.mutate('delete')} disabled={act.isPending}>
            Delete
          </button>
          {c.user && !c.authorBanned && (
            <label className="check small">
              <input type="checkbox" checked={ban} onChange={(e) => setBan(e.target.checked)} /> Also ban {c.user.name}
            </label>
          )}
        </div>
      )}
      <ErrorBox error={act.error ? errorMessage(act.error) : null} />
    </section>
  );
}

function CommentHeader({ c }: { c: AdminComment }) {
  return (
    <div className="row small comment-head">
      <strong>{c.user?.name ?? '(deleted user)'}</strong>
      <span className="muted">{timeAgo(c.createdAt)}</span>
      <span className="muted">on</span>
      <Link to={`/series/${c.seriesId}`}>{c.seriesTitle}</Link>
      {c.episode && (
        <Link to={`/episodes/${c.episodeId}`} className="muted">
          {c.episode.contentType === 'video' ? 'Video' : 'Ep'} {c.episode.number} · {c.episode.title}
        </Link>
      )}
      {c.parentId && <span className="badge badge-muted">Reply</span>}
    </div>
  );
}

function CommentsList() {
  const invalidate = useInvalidate();
  const [search, setSearch] = useState('');
  const [hidden, setHidden] = useState<'' | 'true' | 'false'>('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['admin-comments', search, hidden, page],
    queryFn: () => moderationApi.comments({ search: search || undefined, hidden: hidden || undefined, page }),
    placeholderData: keepPreviousData,
  });
  const toggle = useMutation({
    mutationFn: (c: AdminComment) => moderationApi.setHidden(c.id, !c.isHidden),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: string) => moderationApi.remove(id),
    onSuccess: invalidate,
  });

  return (
    <Card>
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          className="search"
          placeholder="Search comment text…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <select
          value={hidden}
          onChange={(e) => {
            setHidden(e.target.value as typeof hidden);
            setPage(1);
          }}
        >
          <option value="">All</option>
          <option value="false">Visible</option>
          <option value="true">Hidden</option>
        </select>
      </div>
      <ErrorBox error={q.error ? errorMessage(q.error) : toggle.error || remove.error ? errorMessage(toggle.error ?? remove.error) : null} />
      {q.isPending ? (
        <Skeleton height={200} />
      ) : q.data?.data.length ? (
        <div style={{ opacity: q.isPlaceholderData ? 0.55 : 1 }}>
          <ul className="comment-list">
            {q.data.data.map((c) => (
              <li key={c.id}>
                <CommentHeader c={c} />
                <div className="comment-text">{c.text}</div>
                <div className="row small">
                  {c.isHidden && <span className="badge badge-failed">Hidden</span>}
                  {c.reportCount > 0 && <span className="badge badge-muted">{c.reportCount} report(s)</span>}
                  {c.replyCount > 0 && <span className="muted">{c.replyCount} repl{c.replyCount === 1 ? 'y' : 'ies'}</span>}
                  <div className="spacer" />
                  <button className="small-btn" onClick={() => toggle.mutate(c)} disabled={toggle.isPending}>
                    {c.isHidden ? 'Unhide' : 'Hide'}
                  </button>
                  <button
                    className="small-btn danger"
                    disabled={remove.isPending}
                    onClick={() => {
                      const extra = c.replyCount ? ` and its ${c.replyCount} repl${c.replyCount === 1 ? 'y' : 'ies'}` : '';
                      if (confirm(`Delete this comment${extra}? This can't be undone.`)) remove.mutate(c.id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <Pager page={page} total={q.data.pagination.total} limit={LIMIT} onPage={setPage} />
        </div>
      ) : (
        <p className="muted">No comments match.</p>
      )}
    </Card>
  );
}
