/**
 * Small, dependency-free SVG charts for the dashboard (dark surface only, like the rest of the admin).
 *
 * Rules (dataviz skill): one hue per single-series chart (#338ced, validated on the card surface),
 * 2px line + 10% area wash, hairline solid grid, an end dot with a surface ring and one end label,
 * crosshair + tooltip on hover and keyboard, and a table view for every chart.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { formatCount, formatDay } from '../lib/format';

const PLOT_H = 150;
const AXIS_H = 22; // x-axis label band, included in the SVG height
const PAD_TOP = 14;
const PAD_LEFT = 40;
const PAD_RIGHT = 44; // room for the end label

/** Width of an element, kept current with a ResizeObserver. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Clean axis ticks: 0 … a "nice" max (1, 2, 2.5 or 5 × 10^n steps), about 4 intervals. */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
  // Counts are whole numbers: never use a fractional step.
  const s = Math.max(1, step);
  const ticks: number[] = [];
  for (let v = 0; v < max + s; v += s) ticks.push(v);
  return ticks;
}

export interface Point {
  date: string; // UTC day key
  value: number;
}

/** One series over time (small multiple). The card title names the series, so no legend. */
export function LineChart({ data, label }: { data: Point[]; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const gradientId = useId();

  const n = data.length;
  const max = Math.max(0, ...data.map((d) => d.value));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const plotW = Math.max(0, width - PAD_LEFT - PAD_RIGHT);
  const x = (i: number) => PAD_LEFT + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => PAD_TOP + PLOT_H - (v / top) * PLOT_H;
  const baseline = PAD_TOP + PLOT_H;

  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join('');
  const area = n ? `${line}L${x(n - 1).toFixed(1)},${baseline}L${x(0).toFixed(1)},${baseline}Z` : '';
  const xTickIdx = n > 2 ? [0, Math.floor((n - 1) / 2), n - 1] : data.map((_, i) => i);
  const last = data[n - 1];

  const pick = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - box.left) / Math.max(1, box.width);
    setActive(Math.min(n - 1, Math.max(0, Math.round(rel * (n - 1)))));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? n - 1) - 1));
    else if (e.key === 'ArrowRight') setActive((a) => Math.min(n - 1, (a ?? n - 2) + 1));
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(n - 1);
    else return;
    e.preventDefault();
  };

  const a = active !== null ? data[active] : null;
  const tipLeft = active !== null ? Math.min(Math.max(x(active), 70), width - 70) : 0;

  return (
    <div
      ref={ref}
      className="chart"
      tabIndex={0}
      role="img"
      aria-label={`${label}, ${n} days. Use the arrow keys to read each day.`}
      onKeyDown={onKey}
      onFocus={() => setActive((v) => v ?? n - 1)}
      onBlur={() => setActive(null)}
    >
      {width > 0 && n > 0 && (
        <svg width={width} height={PAD_TOP + PLOT_H + AXIS_H} aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--series-1)" stopOpacity="0.14" />
              <stop offset="1" stopColor="var(--series-1)" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD_LEFT} x2={width - PAD_RIGHT} y1={y(t)} y2={y(t)} className={t === 0 ? 'chart-axis' : 'chart-grid'} />
              <text x={PAD_LEFT - 8} y={y(t)} dy="0.32em" textAnchor="end" className="chart-tick">
                {formatCount(t)}
              </text>
            </g>
          ))}
          {xTickIdx.map((i) => (
            <text
              key={i}
              x={x(i)}
              y={baseline + 16}
              textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'}
              className="chart-tick"
            >
              {formatDay(data[i].date)}
            </text>
          ))}
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={line} className="chart-line" />
          {active !== null && (
            <line x1={x(active)} x2={x(active)} y1={PAD_TOP} y2={baseline} className="chart-crosshair" />
          )}
          <circle
            cx={x(active ?? n - 1)}
            cy={y((a ?? last).value)}
            r={4}
            className="chart-dot"
          />
          {active === null && (
            <text x={x(n - 1) + 8} y={y(last.value)} dy="0.32em" className="chart-end-label">
              {formatCount(last.value)}
            </text>
          )}
          <rect
            x={PAD_LEFT}
            y={0}
            width={plotW}
            height={PAD_TOP + PLOT_H}
            fill="transparent"
            onPointerMove={pick}
            onPointerDown={pick}
            onPointerLeave={() => setActive(null)}
          />
        </svg>
      )}
      {a && (
        <div className="chart-tooltip" style={{ left: tipLeft }} aria-live="polite">
          <strong>{formatCount(a.value)}</strong>
          <span>{formatDay(a.date, true)}</span>
        </div>
      )}
    </div>
  );
}

/** Card with a Chart | Table switch: every chart has a table twin. */
export function ChartCard(props: {
  title: string;
  subtitle?: ReactNode;
  table: { head: string[]; rows: (string | number)[][] };
  children: ReactNode;
  dim?: boolean;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  return (
    <section className="card chart-card" style={{ opacity: props.dim ? 0.55 : 1 }}>
      <header className="chart-card-header">
        <h2>{props.title}</h2>
        <div className="tabs" role="tablist" aria-label={`${props.title} view`}>
          {(['chart', 'table'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              className={`tab ${view === v ? 'active' : ''}`}
              onClick={() => setView(v)}
            >
              {v === 'chart' ? 'Chart' : 'Table'}
            </button>
          ))}
        </div>
      </header>
      {props.subtitle && <div className="chart-subtitle">{props.subtitle}</div>}
      {view === 'chart' ? (
        props.children
      ) : (
        <div className="chart-table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                {props.table.head.map((h, i) => (
                  <th key={h} className={i ? 'num' : undefined}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={j ? 'num' : undefined}>
                      {typeof c === 'number' ? formatCount(c) : c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Ranked horizontal bars (largest first): a name, a bar and one figure per row; one hue. */
export function BarList({ rows, empty }: { rows: { key: string; label: ReactNode; value: number; hint?: string }[]; empty: string }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ol className="bar-list">
      {rows.map((r) => (
        <li key={r.key} title={r.hint}>
          <div className="bar-list-label">{r.label}</div>
          <div className="bar-list-track">
            {r.value > 0 && <div className="bar-list-bar" style={{ width: `${(r.value / max) * 100}%` }} />}
          </div>
          <div className="bar-list-value">{formatCount(r.value)}</div>
        </li>
      ))}
    </ol>
  );
}

/** A headline number: label, value, and an optional note under it. */
export function StatTile({ label, value, note, to }: { label: string; value: number | string; note?: ReactNode; to?: ReactNode }) {
  return (
    <div className="stat-tile">
      <div className="stat-tile-label">{label}</div>
      <div className="stat-tile-value">{typeof value === 'number' ? formatCount(value) : value}</div>
      {note && <div className="stat-tile-note">{note}</div>}
      {to}
    </div>
  );
}
