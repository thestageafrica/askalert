'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, cn } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import {
  ATTENTION, change, dashboardSchema, daysIn, funnel, keepDashboard, keptDashboard, lagosToday, minutesText, presetRange, PRESETS, rangeProblem, series, showDay, topParts,
  type Dashboard, type Range,
} from '../../lib/dashboard';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { formatWhen, labelForSlug } from '../../lib/request-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { Notice, PageHeader, Panel } from '../admin-ui';
import { DbSizeCard } from '../db-size-card';
import { PlanSummaryCard } from '../plan-summary-card';
import { TopPosts } from '../posts-view';
import { BarRows, DayLines, Sparkline } from './charts';

type Tile = { key: string; label: string; href?: string; upIsGood?: boolean; money?: boolean; standing?: boolean };
const COUNTS: Tile[] = [
  { key: 'buyers', label: 'New buyers', href: '/users/' },
  { key: 'vendors', label: 'New vendors', href: '/vendors/' },
  { key: 'requests', label: 'Requests', href: '/requests/' },
  { key: 'quotes', label: 'Quotes' },
  { key: 'bookings', label: 'Bookings', href: '/bookings/' },
  { key: 'completed', label: 'Completed jobs', href: '/bookings/' },
  { key: 'active_vendors', label: 'Active vendors', href: '/vendors/?status=approved', standing: true },
  { key: 'waiting_vendors', label: 'Waiting for review', href: '/vendors/?status=pending_review', upIsGood: false, standing: true },
];
const MONEY: Tile[] = [
  { key: 'booking_value', label: 'Value of bookings', money: true },
  { key: 'fees', label: 'AskAlert fees', href: '/reports/fees/', money: true },
  { key: 'refunds', label: 'Refunds', href: '/payments/#refunds', money: true, upIsGood: false },
];

function NumberCard({ tile, data, days }: { tile: Tile; data: Dashboard; days: string[] }) {
  const t = data.totals[tile.key];
  if (!t) return null;
  const c = change(t, tile.upIsGood ?? true);
  const show = (n: number | null) => (n === null ? '–' : tile.money ? formatNairaFromKobo(n) : n.toLocaleString('en-NG'));
  const known = tile.standing ? days.filter((d) => t.days[d] !== undefined) : days;
  const body = (
    <>
      <p className="text-sm font-semibold text-muted-foreground">{tile.label}</p>
      <p className={cn('mt-1 font-extrabold tracking-tight tabular-nums', tile.money ? 'break-words text-xl sm:text-2xl' : 'text-2xl sm:text-3xl')}>{show(t.now)}</p>
      <p className="mt-1 text-xs">
        <span aria-hidden className={cn('mr-1 inline-block size-1.5 rounded-full align-middle', c.good === null ? 'bg-muted-foreground' : c.good ? 'bg-success' : 'bg-danger')} />
        <b>{c.text}</b>{t.before === null || t.before === t.now ? null : <span className="text-muted-foreground"> · {show(t.before)} before</span>}
      </p>
      <div className="mt-2"><Sparkline values={series(t, known)} /></div>
    </>
  );
  const box = 'block min-w-0 rounded-2xl border border-border/70 bg-card p-4 shadow-sm';
  return <li>{tile.href ? <Link href={tile.href} className={cn(box, 'transition hover:border-orange-500/50')}>{body}</Link> : <div className={box}>{body}</div>}</li>;
}

function RangePicker({ range, today, busy, onRange }: { range: Range; today: string; busy: boolean; onRange: (range: Range) => void }) {
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState(range);
  const problem = rangeProblem(draft, today);
  const pill = (on: boolean) => cn('min-h-11 rounded-full border px-4 text-sm font-bold', on ? 'border-orange-500 bg-orange-500 text-navy-950' : 'border-border bg-card text-foreground');
  const chosen = custom ? null : PRESETS.find((p) => { const r = presetRange(p.days, today); return r.from === range.from && r.to === range.to; })?.id;
  return (
    <div>
      <div role="group" aria-label="Days to show" className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" aria-pressed={chosen === p.id} className={pill(chosen === p.id)} onClick={() => { setCustom(false); onRange(presetRange(p.days, today)); }}>{p.label}</button>
        ))}
        <button type="button" aria-pressed={!chosen} aria-expanded={custom} className={pill(!chosen)} onClick={() => { setDraft(range); setCustom((v) => !v); }}>Custom</button>
        {busy ? <span role="status" className="text-sm text-muted-foreground">Loading…</span> : null}
      </div>
      {custom ? (
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (!problem) { onRange(draft); setCustom(false); } }}>
          {(['from', 'to'] as const).map((side) => (
            <label key={side} className="text-sm font-semibold">{side === 'from' ? 'First day' : 'Last day'}
              <input type="date" max={today} value={draft[side]} onChange={(e) => setDraft({ ...draft, [side]: e.target.value })} className="mt-1 block min-h-11 rounded-xl border border-border bg-card px-3 text-base text-foreground" />
            </label>
          ))}
          <Button type="submit" disabled={problem !== null}>Show</Button>
          {problem ? <p role="alert" className="w-full text-sm">{problem}</p> : null}
        </form>
      ) : null}
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3 py-2 text-sm"><dt>{label}</dt><dd className="text-base font-extrabold tabular-nums">{children}</dd></div>
);

function Everything({ data, days }: { data: Dashboard; days: string[] }) {
  const steps = funnel(data);
  const attention = ATTENTION.flatMap((a) => { const n = data.attention[a.key]; return n === undefined ? [] : [{ ...a, n }]; }).sort((a, b) => Number(b.n > 0) - Number(a.n > 0));
  const part = (p: { slug: string; n: number }) => ({ key: p.slug, label: p.slug === 'others' ? 'All others' : p.slug ? labelForSlug(p.slug) : 'Not said', n: p.n });
  const money = MONEY.filter((t) => t.key in data.totals);
  const counts = COUNTS.filter((t) => t.key in data.totals);
  return (
    <>
      {counts.length > 0 ? <ul aria-label="Numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">{counts.map((t) => <NumberCard key={t.key} tile={t} data={data} days={days} />)}</ul> : null}
      {money.length > 0 ? <ul aria-label="Money" className="grid gap-3 sm:grid-cols-3">{money.map((t) => <NumberCard key={t.key} tile={t} data={data} days={days} />)}</ul> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Needs attention" description="Counted now.">
          <ul className="divide-y divide-border/60">
            {attention.map((a) => (
              <li key={a.key}>
                <Link href={a.href} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm hover:underline">
                  <span className={a.n > 0 ? 'font-bold' : 'text-muted-foreground'}>{a.label}</span>
                  <span className={cn('min-w-8 rounded-full px-2.5 py-1 text-center font-bold tabular-nums', a.n > 0 ? 'bg-orange-500 text-navy-950' : 'bg-card-muted text-muted-foreground')}>{a.n}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        {data.window ? (
          <Panel title="WhatsApp windows" description="People AskAlert can write to freely now.">
            <dl className="divide-y divide-border/60">
              <Row label="Open">{data.window.open}</Row>
              <Row label={`Of these, ending within ${data.window.ending_hours} hours`}>{data.window.ending}</Row>
              <Row label="Closed">{data.window.closed}</Row>
              <Row label="Taps on the card today">{data.window.taps}</Row>
            </dl>
          </Panel>
        ) : null}
        {data.categories ? (
          <>
            <Panel title="Requests and bookings per day">
              <DayLines label="Requests and bookings per day" days={days} lines={[{ label: 'Requests', color: 'chart-1', values: series(data.totals.requests, days) }, { label: 'Bookings', color: 'chart-2', values: series(data.totals.bookings, days) }]} />
            </Panel>
            <Panel title="From request to finished job" description="What became of the requests made in these days.">
              <BarRows label="From request to finished job" empty="No requests in these days." rows={steps[0]!.n === 0 ? [] : steps.map((s) => ({ key: s.label, label: s.label, n: s.n, note: s.lost === null ? undefined : `${s.lost}% dropped off at this step` }))} />
            </Panel>
            <Panel title="Requests by category">
              <BarRows label="Requests by category" empty="No requests in these days." rows={topParts(data.categories).map(part)} />
            </Panel>
            <Panel title="Requests by area">
              <BarRows label="Requests by area" empty="No requests in these days." rows={topParts(data.areas ?? []).map(part)} />
            </Panel>
            <Panel title="Time to the first quote" description="Half of the requests that got a quote had one within this time.">
              <p className="text-3xl font-extrabold tracking-tight">{minutesText(data.first_quote?.now ?? null)}</p>
              <p className="mt-1 text-sm text-muted-foreground">Before: {minutesText(data.first_quote?.before ?? null)}</p>
            </Panel>
            <Panel title="Waiting with no quote" description="Requests open now, by category. More vendors are needed at the top." actions={<Link href="/supply/" className="inline-flex min-h-11 items-center text-sm font-bold text-orange-text underline">Open the demand board</Link>}>
              <BarRows label="Waiting requests by category" empty="No request is waiting for a quote." rows={(data.waiting ?? []).slice(0, 8).map((w) => ({ ...part(w), note: `${w.vendors} approved ${w.vendors === 1 ? 'vendor' : 'vendors'}` }))} />
            </Panel>
            <TopPosts />
          </>
        ) : null}
      </div>
    </>
  );
}

function More() {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-bold text-orange-text underline underline-offset-2">Paid plans and database size</summary>
      {open ? <div className="mt-3 space-y-4"><PlanSummaryCard /><DbSizeCard /></div> : null}
    </details>
  );
}

export function DashboardView() {
  const [today] = useState(() => lagosToday());
  const [range, setRange] = useState<Range>(() => presetRange(7, today));
  const [data, setData] = useState<Dashboard | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [off, setOff] = useState(false);
  const turn = useRef(0);

  const load = useCallback(async (next: Range, fresh: boolean) => {
    const mine = ++turn.current;
    const client = adminBrowserClient();
    if (!client) { setOff(true); return; }
    const who = (await client.auth.getSession()).data.session?.user.id ?? '';
    const key = `${who} ${next.from} ${next.to}`;
    const hit = fresh ? null : keptDashboard(key);
    if (mine !== turn.current) return;
    setFailed(false);
    if (hit) { setData(hit); setBusy(false); return; }
    setBusy(true);
    const parsed = dashboardSchema.safeParse((await adminRpc(client, 'admin_dashboard', { p_from: next.from, p_to: next.to })).data);
    if (mine !== turn.current) return;
    setBusy(false);
    if (!parsed.success) { setFailed(true); return; }
    keepDashboard(key, parsed.data);
    setData(parsed.data);
  }, []);
  useEffect(() => { void load(range, false); }, [load, range]);

  const days = data ? daysIn(data) : [];
  const same = data && data.from === data.to;
  return (
    <div className="space-y-5">
      <PageHeader title="Dashboard" description={data ? `${same ? showDay(data.to) : `${showDay(data.from)} to ${showDay(data.to)}`}, Lagos time. ${same ? 'The change is against the whole day before.' : `The change is against the ${days.length} days before.`}` : 'Lagos time.'} />
      <RangePicker range={range} today={today} busy={busy} onRange={setRange} />
      {off ? <Notice>This build is not connected to Supabase, so there are no live numbers to show.</Notice> : null}
      {failed ? <Notice tone="danger">The dashboard did not load. <button type="button" className="min-h-11 font-bold underline" onClick={() => void load(range, true)}>Try again</button></Notice> : null}
      {data ? (
        <div className={cn('space-y-5 transition-opacity', busy && 'opacity-60')}>
          <Everything data={data} days={days} />
          <p className="text-xs text-muted-foreground">
            Today was last counted {data.updated_at ? formatWhen(data.updated_at) : 'never'}, and is counted each hour. Earlier days are counted again each night, so a booking made today for an older request shows tomorrow.
          </p>
          {data.categories ? <More /> : null}
        </div>
      ) : off || failed ? null : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true">{Array.from({ length: 8 }, (_, i) => <div key={i} className="h-36 animate-pulse rounded-2xl bg-card-muted" />)}</div>
      )}
    </div>
  );
}
