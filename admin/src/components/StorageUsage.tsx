import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../api/client';
import { adminApi } from '../api/endpoints';
import { formatBytes } from '../lib/format';
import { Card, ErrorBox, Skeleton } from './ui';

const eps = (n: number) => `${n} episode${n === 1 ? '' : 's'}`;

/** Storage used vs the free-tier budget. Amber at 80%, red at 95% (same numbers as `fap-ingest usage`). */
export function StorageUsageCard() {
  const usage = useQuery({ queryKey: ['storage-usage'], queryFn: adminApi.usage, refetchInterval: 30_000 });

  if (usage.isPending) return <Skeleton height={160} />;
  if (usage.error) return <ErrorBox error={errorMessage(usage.error)} />;
  const u = usage.data;
  const b = u.breakdown;

  return (
    <Card title="Storage" actions={<span className={`badge usage-${u.level}`}>{u.percent}% used</span>}>
      <div className="usage-numbers">
        <strong>{formatBytes(u.usedBytes)}</strong> <span className="muted">of {u.budgetGb} GB budget</span>
      </div>
      <div
        className={`usage-bar usage-${u.level}`}
        role="progressbar"
        aria-valuenow={u.percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div style={{ width: `${Math.min(100, Math.max(u.percent, u.usedBytes ? 0.5 : 0))}%` }} />
        <span className="usage-mark" style={{ left: `${u.thresholds.warningPercent}%` }} title="80% warning" />
        <span className="usage-mark" style={{ left: `${u.thresholds.criticalPercent}%` }} title="95% critical" />
      </div>
      {u.level !== 'ok' && (
        <div className={u.level === 'critical' ? 'error-box' : 'warn-box'}>
          {u.level === 'critical'
            ? `Storage is at ${u.percent}% (≥ ${u.thresholds.criticalPercent}%). Host new videos on YouTube or remove old ones.`
            : `Storage is at ${u.percent}% (≥ ${u.thresholds.warningPercent}%). Consider hosting some videos on YouTube.`}
        </div>
      )}
      <table className="table compact">
        <tbody>
          <tr>
            <td>Comics</td>
            <td>{eps(b.comics.episodes)}</td>
            <td className="num">{formatBytes(b.comics.bytes)}</td>
          </tr>
          <tr>
            <td>Videos in storage</td>
            <td>{eps(b.videos.episodes - b.videos.youtubeEpisodes)}</td>
            <td className="num">{formatBytes(b.videos.bytes)}</td>
          </tr>
          <tr>
            <td>Videos on YouTube</td>
            <td>{eps(b.videos.youtubeEpisodes)}</td>
            <td className="num muted">0 B</td>
          </tr>
          <tr>
            <td>Covers &amp; banners</td>
            <td />
            <td className="num">{formatBytes(b.images.bytes)}</td>
          </tr>
        </tbody>
      </table>
    </Card>
  );
}
