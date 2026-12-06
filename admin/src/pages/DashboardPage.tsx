import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../api/client';
import { adminApi, statsApi } from '../api/endpoints';
import type { DailyStat, Stats } from '../api/types';
import { BarList, ChartCard, LineChart, StatTile } from '../components/charts';
import { StorageUsageCard } from '../components/StorageUsage';
import { Card, ErrorBox, Skeleton } from '../components/ui';
import { formatCount, formatDay } from '../lib/format';

const RANGES = [7, 30, 90] as const;
type Metric = Exclude<keyof DailyStat, 'date'>;

const CHARTS: { metric: Metric; title: string; what: string }[] = [
  { metric: 'reads', title: 'Reads', what: 'Episodes opened by signed-in readers (first time each)' },
  { metric: 'activeUsers', title: 'Active readers', what: 'Signed-in readers who used the app' },
  { metric: 'newUsers', title: 'New accounts', what: 'Sign-ups' },
  { metric: 'comments', title: 'Comments', what: 'Comments and replies' },
  { metric: 'likes', title: 'Likes', what: 'Likes on episodes' },
];

const sum = (daily: DailyStat[], m: Metric) => daily.reduce((t, d) => t + d[m], 0);

export function DashboardPage() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const stats = useQuery({
    queryKey: ['stats', days],
    queryFn: () => statsApi.get(days),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

  return (
    <>
      <div className="filter-row">
        <h1>Dashboard</h1>
        <div className="spacer" />
        <div className="tabs" role="tablist" aria-label="Date range">
          {RANGES.map((r) => (
            <button
              key={r}
              role="tab"
              aria-selected={days === r}
              className={`tab ${days === r ? 'active' : ''}`}
              onClick={() => setDays(r)}
            >
              Last {r} days
            </button>
          ))}
        </div>
      </div>

      {stats.error && !stats.data && <ErrorBox error={errorMessage(stats.error)} />}
      {stats.isPending ? <Skeleton height={420} /> : stats.data && <Analytics s={stats.data} days={days} dim={stats.isPlaceholderData} />}

      <div className="two-col">
        <StorageUsageCard />
        <ContentCard s={stats.data} />
      </div>
      <IngestCard />
    </>
  );
}

function Analytics({ s, days, dim }: { s: Stats; days: number; dim: boolean }) {
  const { totals, daily } = s;
  const range = `last ${days} days`;
  return (
    <div className="stack-lg" style={{ opacity: dim ? 0.55 : 1 }}>
      <div className="kpi-row">
        <StatTile label="Readers" value={totals.users} note={`+${formatCount(sum(daily, 'newUsers'))} in the ${range}`} />
        <StatTile label="Active readers" value={totals.activeUsers7d} note="signed in, last 7 days" />
        <StatTile label="Reads" value={sum(daily, 'reads')} note={`${formatCount(totals.reads)} all time`} />
        <StatTile label="Likes" value={sum(daily, 'likes')} note={`${formatCount(totals.likes)} all time`} />
        <StatTile label="Comments" value={sum(daily, 'comments')} note={`${formatCount(totals.comments)} visible`} />
        <StatTile
          label="Open reports"
          value={totals.openReports}
          note={totals.openReports ? 'comments waiting for review' : 'nothing to review'}
          to={
            totals.openReports ? (
              <Link to="/moderation" className="stat-tile-link">
                Review →
              </Link>
            ) : undefined
          }
        />
      </div>

      <div className="small-multiples">
        {CHARTS.map((c) => (
          <ChartCard
            key={c.metric}
            title={c.title}
            subtitle={`${c.what} · ${formatCount(sum(daily, c.metric))} in the ${range}`}
            table={{
              head: ['Day', c.title],
              rows: [...daily].reverse().map((d) => [formatDay(d.date, true), d[c.metric]]),
            }}
          >
            <LineChart label={`${c.title} per day`} data={daily.map((d) => ({ date: d.date, value: d[c.metric] }))} />
          </ChartCard>
        ))}
      </div>

      <div className="two-col even">
        <Card title="Top series (all-time reads)">
          <BarList
            empty="No reads yet."
            rows={s.topSeries.map((t) => ({
              key: t.id,
              label: <Link to={`/series/${t.id}`}>{t.title}</Link>,
              value: t.reads,
              hint: t.ratingCount ? `★ ${t.ratingAvg} from ${t.ratingCount} rating(s)` : 'No ratings yet',
            }))}
          />
        </Card>
        <Card title="Top rated episodes">
          {s.topRated.length ? (
            <table className="table compact">
              <thead>
                <tr>
                  <th>Episode</th>
                  <th className="num">Rating</th>
                  <th className="num">Ratings</th>
                </tr>
              </thead>
              <tbody>
                {s.topRated.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <EpisodeLabel e={e} />
                    </td>
                    <td className="num">★ {e.ratingAvg.toFixed(1)}</td>
                    <td className="num">{formatCount(e.ratingCount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No ratings yet.</p>
          )}
        </Card>
      </div>

      <Card title="Most read episodes">
        {s.topEpisodes.length ? (
          <table className="table compact">
            <thead>
              <tr>
                <th>Episode</th>
                <th className="num">Reads</th>
                <th className="num">Likes</th>
                <th className="num">Comments</th>
              </tr>
            </thead>
            <tbody>
              {s.topEpisodes.map((e) => (
                <tr key={e.id}>
                  <td>
                    <EpisodeLabel e={e} />
                  </td>
                  <td className="num">{formatCount(e.reads)}</td>
                  <td className="num">{formatCount(e.likes)}</td>
                  <td className="num">{formatCount(e.comments)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">No episodes published yet.</p>
        )}
      </Card>
    </div>
  );
}

function EpisodeLabel({ e }: { e: Stats['topEpisodes'][number] | Stats['topRated'][number] }) {
  return (
    <Link to={`/episodes/${e.id}`} className="ep-label">
      <span className={`badge type-${e.contentType}`}>{e.contentType}</span>
      <span>
        {e.seriesTitle} · Ep {e.number}
        <span className="muted"> — {e.title}</span>
      </span>
    </Link>
  );
}

function ContentCard({ s }: { s: Stats | undefined }) {
  const t = s?.totals;
  return (
    <Card title="Content">
      <div className="stat-row">
        {[
          ['series', t?.series],
          ['comic episodes', t?.comicEpisodes],
          ['videos', t?.videoEpisodes],
          ['scheduled', t?.scheduled],
        ].map(([label, v]) => (
          <div className="stat" key={label as string}>
            <div className="stat-value">{v === undefined ? '…' : formatCount(v as number)}</div>
            <div className="muted small">{label}</div>
          </div>
        ))}
      </div>
      <div className="hint" style={{ marginTop: 8 }}>
        Published only. Scheduled episodes go live automatically at their time.
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        <Link to="/series" className="button">
          Manage series
        </Link>
        <Link to="/series/new" className="button primary">
          + New series
        </Link>
      </div>
    </Card>
  );
}

function IngestCard() {
  const config = useQuery({ queryKey: ['admin-config'], queryFn: adminApi.config, staleTime: Infinity });
  return (
    <Card title="Adding episodes">
      <p className="muted" style={{ marginTop: 0 }}>
        The main workflow is the <strong>ingest CLI</strong> on your PC: it converts PDFs, compresses videos and uploads
        straight to storage, and it resumes if interrupted. See <code>tools/ingest/README.md</code>.
      </p>
      <pre className="code">{`cd tools/ingest
npm run ingest -- --publish folder --dir <content folder>
npm run ingest -- usage`}</pre>
      <p className="muted small">
        The admin panel can also upload small, already-compressed MP4s and link YouTube videos
        {config.data?.serverPdfProcessing ? ', and convert small PDFs on this (development) server.' : '.'}
        {config.data && !config.data.directUploads && (
          <span className="error-text"> Direct uploads are off: the server needs STORAGE_DRIVER=s3.</span>
        )}
      </p>
    </Card>
  );
}
