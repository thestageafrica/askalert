'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { showDay } from '../../lib/dashboard';

export type Line = { label: string; values: number[]; color: 'chart-1' | 'chart-2' };
const STROKE = { 'chart-1': 'stroke-chart-1', 'chart-2': 'stroke-chart-2' } as const;
const FILL = { 'chart-1': 'fill-chart-1', 'chart-2': 'fill-chart-2' } as const;
const KEY = { 'chart-1': 'bg-chart-1', 'chart-2': 'bg-chart-2' } as const;

/** A quiet line under a number. The number itself is the text, so the line is decoration. */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <div className="h-8" />;
  const max = Math.max(...values, 1);
  const points = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - (v / max) * 24}`).join(' ');
  return (
    <svg aria-hidden viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full">
      <polyline points={points} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-chart-1" />
    </svg>
  );
}

export function AsTable({ label, head, rows }: { label: string; head: string[]; rows: Array<Array<string | number>> }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-orange-text underline underline-offset-2">Show as a table</summary>
      <div className="max-h-72 overflow-auto rounded-xl border border-border">
        <table className="w-full text-left tabular-nums">
          <caption className="sr-only">{label}</caption>
          <thead className="bg-card-muted">
            <tr>{head.map((h) => <th key={h} scope="col" className="px-3 py-2 font-bold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={String(r[0])} className="border-t border-border/60">
                {r.map((c, i) => (i === 0 ? <th key={i} scope="row" className="px-3 py-2 font-medium">{c}</th> : <td key={i} className="px-3 py-2">{c}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seen = new ResizeObserver(([entry]) => entry && setWidth(Math.max(200, entry.contentRect.width)));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return { ref, width };
}

/** A round top for the axis that splits into two whole numbers. */
export function niceTop(max: number): number {
  if (max <= 2) return 2;
  const size = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 6, 8, 10].map((m) => m * size).find((n) => n >= max && n % 2 === 0) ?? max + (max % 2);
}

const H = 180;
const PAD = { left: 34, right: 10, top: 10, bottom: 24 };

/** Up to two lines over the same days. Point at it, or use the arrow keys, to read one day. */
export function DayLines({ label, days, lines }: { label: string; days: string[]; lines: Line[] }) {
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const top = niceTop(Math.max(...lines.flatMap((l) => l.values), 0));
  const inner = width - PAD.left - PAD.right;
  const x = (i: number) => PAD.left + (days.length === 1 ? inner / 2 : (i / (days.length - 1)) * inner);
  const y = (v: number) => PAD.top + (1 - v / top) * (H - PAD.top - PAD.bottom);
  const last = days.length - 1;
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const left = e.clientX - e.currentTarget.getBoundingClientRect().left - PAD.left;
    setAt(Math.min(last, Math.max(0, Math.round((left / inner) * last))));
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setAt((old) => Math.min(last, Math.max(0, (old ?? last) + step)));
  };
  const ticks = last === 0 ? [0] : last < 2 ? [0, last] : [0, Math.round(last / 2), last];
  return (
    <figure>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold">
        {lines.map((l) => (
          <span key={l.label} className="inline-flex items-center gap-1.5"><span aria-hidden className={`h-0.5 w-4 rounded-full ${KEY[l.color]}`} />{l.label}</span>
        ))}
      </figcaption>
      <div ref={ref} className="relative mt-2">
        <svg
          role="img" aria-label={`${label}. ${lines.map((l) => `${l.label}: ${l.values.reduce((a, b) => a + b, 0)} in all`).join('. ')}.`}
          tabIndex={0} width="100%" height={H} className="block touch-pan-y rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}
        >
          {[0, top / 2, top].map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} />
              <text x={PAD.left - 6} y={y(v) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">{v.toLocaleString('en-NG')}</text>
            </g>
          ))}
          {ticks.map((i) => (
            <text key={i} x={x(i)} y={H - 6} textAnchor={last === 0 ? 'middle' : i === 0 ? 'start' : i === last ? 'end' : 'middle'} className="fill-muted-foreground text-[11px]">{showDay(days[i]!)}</text>
          ))}
          {at === null ? null : <line x1={x(at)} x2={x(at)} y1={PAD.top} y2={H - PAD.bottom} className="stroke-muted-foreground" strokeWidth={1} />}
          {lines.map((l) => (
            <g key={l.label}>
              <polyline points={l.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className={STROKE[l.color]} />
              <circle cx={x(at ?? last)} cy={y(l.values[at ?? last] ?? 0)} r={4.5} strokeWidth={2} className={`${FILL[l.color]} stroke-card`} />
            </g>
          ))}
        </svg>
        {at === null ? null : (
          <div role="status" className="pointer-events-none absolute top-0 z-10 rounded-xl border border-border bg-card px-3 py-2 text-xs shadow-lg" style={at > last / 2 ? { right: width - x(at) + 10 } : { left: x(at) + 10 }}>
            <p className="font-semibold">{showDay(days[at]!)}</p>
            {lines.map((l) => (
              <p key={l.label} className="mt-1 flex items-center gap-1.5"><span aria-hidden className={`h-0.5 w-3 rounded-full ${KEY[l.color]}`} /><b className="tabular-nums">{l.values[at]}</b> {l.label.toLowerCase()}</p>
            ))}
          </div>
        )}
      </div>
      <AsTable label={label} head={['Day', ...lines.map((l) => l.label)]} rows={days.map((d, i) => [showDay(d), ...lines.map((l) => l.values[i] ?? 0)]).reverse()} />
    </figure>
  );
}

export type Bar = { key: string; label: string; n: number; note?: ReactNode };
/** Bars with their number written beside them, so the list is its own table. */
export function BarRows({ label, rows, empty }: { label: string; rows: Bar[]; empty: string }) {
  const max = Math.max(...rows.map((r) => r.n), 1);
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul aria-label={label} className="space-y-3">
      {rows.map((r) => (
        <li key={r.key} className="rounded-lg hover:bg-card-muted/60" title={`${r.label}: ${r.n.toLocaleString('en-NG')}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 font-semibold">{r.label}</span>
            <span className="shrink-0 font-bold tabular-nums">{r.n.toLocaleString('en-NG')}</span>
          </div>
          <div aria-hidden className="mt-1 h-2.5"><div className="h-full rounded-r bg-chart-1" style={{ width: r.n === 0 ? 2 : `${Math.max((r.n / max) * 100, 1)}%` }} /></div>
          {r.note ? <p className="mt-1 text-xs text-muted-foreground">{r.note}</p> : null}
        </li>
      ))}
    </ul>
  );
}
