import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../api/client';
import { seriesApi } from '../api/endpoints';
import { Card, ErrorBox, Skeleton } from '../components/ui';

const LIMIT = 20;

export function SeriesListPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['series', { search, page }],
    queryFn: () => seriesApi.list({ search: search || undefined, page, limit: LIMIT }),
    placeholderData: keepPreviousData,
  });
  const total = query.data?.pagination.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / LIMIT));

  return (
    <Card
      title={`Series (${total})`}
      actions={
        <>
          <input
            className="search"
            placeholder="Search titles…"
            value={search}
            onChange={(e) => (setSearch(e.target.value), setPage(1))}
          />
          <Link to="/series/new" className="button primary">
            + New series
          </Link>
        </>
      }
    >
      <ErrorBox error={query.error ? errorMessage(query.error) : null} />
      {query.isPending ? (
        <div className="stack">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} height={72} />
          ))}
        </div>
      ) : query.data?.data.length === 0 ? (
        <p className="empty">No series yet. Create your first one!</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th />
              <th>Title</th>
              <th>Reader default</th>
              <th>Status</th>
              <th>Episodes</th>
              <th>Visibility</th>
            </tr>
          </thead>
          <tbody>
            {query.data?.data.map((s) => (
              <tr key={s.id}>
                <td className="thumb-cell">
                  {s.coverUrl ? (
                    <img src={s.coverUrl} alt="" className="cover-thumb" />
                  ) : (
                    <div className="cover-thumb" />
                  )}
                </td>
                <td>
                  <Link to={`/series/${s.id}`} className="strong">
                    {s.title}
                  </Link>
                  <div className="muted small">{s.genres.join(' · ') || '—'}</div>
                </td>
                <td className="small">
                  {s.readingMode === 'vertical' ? 'Vertical' : 'Horizontal'} · {s.readingDirection.toUpperCase()}
                </td>
                <td className="small">{s.status}</td>
                <td>{s.episodeCount}</td>
                <td>
                  <span className={`badge ${s.isPublished ? 'badge-published' : 'badge-draft'}`}>
                    {s.isPublished ? 'Published' : 'Hidden'}
                  </span>
                  {s.isFeatured && <span className="badge badge-featured">Featured</span>}
                  {s.isMature && <span className="badge badge-failed">18+</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pages > 1 && (
        <div className="row pager">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            ← Prev
          </button>
          <span className="muted">
            Page {page} of {pages}
          </span>
          <button disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Next →
          </button>
        </div>
      )}
    </Card>
  );
}
