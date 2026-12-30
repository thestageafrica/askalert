'use client';

import { MyId } from './my-id';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Skeleton } from '@askalert/ui';
import { AppHeader } from './app-header';
import { KINDS, PRESETS, fetchHistory, fetchSummary, lagosDay, lagosTime, meterState, meters, money, rangeLine, rowTitle, toCsv, type Preset, type Query, type UsageMode, type UsageRow, type UsageSummary } from '../../lib/app/usage';
import { useFeatureSwitches } from '../../lib/app/feature-switches';

const chip = (on: boolean) =>
  `min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold ${on ? 'border-orange-500 bg-orange-500/15 text-foreground' : 'border-border bg-card text-muted-foreground'}`;

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-3">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-extrabold tabular-nums text-foreground">{value}</p>
    </div>
  );
}

function Chart({ daily }: { daily: UsageSummary['daily'] }) {
  if (daily.length === 0) return null;
  const spending = daily.some((d) => d.spent > 0);
  const value = (d: UsageSummary['daily'][number]) => (spending ? d.spent : d.used);
  const top = Math.max(...daily.map(value), 1);
  return (
    <figure className="rounded-2xl border border-border/60 bg-card p-3">
      <figcaption className="text-xs font-semibold text-muted-foreground">{spending ? 'Credits spent each day' : 'Plan use each day'}</figcaption>
      <div aria-hidden="true" className="mt-2 flex h-24 items-end gap-1">
        {daily.map((d) => (
          <div key={d.day} className="min-w-0.5 flex-1 rounded-t bg-orange-500" style={{ height: `${Math.max(4, (value(d) / top) * 100)}%` }} />
        ))}
      </div>
      <ul className="sr-only">
        {daily.map((d) => (
          <li key={d.day}>{d.day}: {spending ? money(d.spent) : d.used}</li>
        ))}
      </ul>
    </figure>
  );
}

export function UsageView({ mode }: { mode: UsageMode }) {
  const switches = useFeatureSwitches();
  const [query, setQuery] = useState<Query>({ mode, preset: '1m', kind: '', feature: '' });
  const [dates, setDates] = useState({ from: '', to: '' });
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const planHref = mode === 'vendor' ? '/vendor/plan/' : '/app/plan/';
  const creditsHref = mode === 'vendor' ? '/vendor/credits/' : '/app/credits/';
  const on = switches?.usage_history === true;
  const waitingForDates = query.preset === 'custom' && !(query.from && query.to);

  useEffect(() => {
    if (!on || waitingForDates) return;
    let current = true;
    setRows(null);
    setFailed(false);
    void Promise.all([fetchSummary(query), fetchHistory(query)]).then(([s, h]) => {
      if (!current) return;
      setSummary(s);
      setRows(h?.rows ?? []);
      setMore(h?.more ?? false);
      setFailed(!s || !h);
    });
    return () => {
      current = false;
    };
  }, [on, waitingForDates, query]);

  const loadMore = useCallback(async () => {
    const next = await fetchHistory(query, rows?.at(-1));
    if (!next) return setFailed(true);
    setRows((list) => [...(list ?? []), ...next.rows]);
    setMore(next.more);
  }, [query, rows]);

  const download = async () => {
    const all: UsageRow[] = [];
    let page = await fetchHistory(query, undefined, 200);
    while (page) {
      all.push(...page.rows);
      page = page.more && all.length < 5000 ? await fetchHistory(query, all.at(-1), 200) : null;
    }
    const url = URL.createObjectURL(new Blob([`﻿${toCsv(all)}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `askalert-${mode}-usage.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const choose = (preset: Preset) => setQuery((q) => ({ ...q, preset, from: undefined, to: undefined }));
  const title = mode === 'vendor' ? 'Vendor usage' : 'Buyer usage';

  if (switches === null) return <div className="pt-4"><Skeleton className="h-40 w-full" /></div>;
  if (!on) {
    return (
      <div>
        <AppHeader title={title} />
        <div className="space-y-3 ">
          <p className="text-sm text-muted-foreground">Usage history is not available yet.</p>
          <Button href={planHref} variant="secondary" className="min-h-11 w-full">Your plan</Button>
        </div>
      </div>
    );
  }

  const list = summary ? meters(mode, summary.plan) : [];
  return (
    <div>
      <AppHeader title={title} />
      <div className="mx-auto max-w-5xl space-y-4 pt-2">
        <MyId />
        {summary ? (
          <section className="rounded-[1.5rem] border border-border/60 bg-card p-5">
            <p className="text-xs font-semibold text-muted-foreground">{summary.plan.planName} · renews {lagosTime(summary.plan.endsAt)}</p>
            <p className="mt-1 text-4xl font-extrabold tabular-nums text-foreground">{money(summary.plan.walletBalanceMinor)}</p>
            <p className="text-sm text-muted-foreground">credit balance</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button href={creditsHref} className="min-h-11">Top up</Button>
              <Button href={planHref} variant="secondary" className="min-h-11">Change plan</Button>
            </div>
          </section>
        ) : null}

        <div className="sticky top-0 z-10 -mx-4 bg-background px-4 py-2">
          <div role="group" aria-label="Time range" className="flex gap-2 overflow-x-auto pb-1">
            {PRESETS.map(([key, label]) => (
              <button key={key} type="button" aria-pressed={query.preset === key} className={chip(query.preset === key)} onClick={() => choose(key)}>{label}</button>
            ))}
          </div>
          {summary && !waitingForDates ? <p className="text-xs text-muted-foreground">{rangeLine(summary.from, summary.to)}</p> : null}
        </div>

        {query.preset === 'custom' ? (
          <div className="grid grid-cols-2 gap-2">
            <Input label="From" type="date" value={dates.from} onChange={(e) => setDates((d) => ({ ...d, from: e.target.value }))} />
            <Input label="To" type="date" value={dates.to} onChange={(e) => setDates((d) => ({ ...d, to: e.target.value }))} />
            <Button type="button" className="col-span-2 min-h-11" disabled={!dates.from || !dates.to || dates.from > dates.to}
              onClick={() => setQuery((q) => ({ ...q, from: lagosDay(dates.from, false), to: lagosDay(dates.to, true) }))}>Show</Button>
            <p className="col-span-2 text-xs text-muted-foreground">Up to 12 months.</p>
          </div>
        ) : null}

        {summary ? (
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Card label="Credits spent" value={money(summary.spent)} />
            <Card label="Credits bought" value={money(summary.bought)} />
            <Card label="Paid to AskAlert" value={money(summary.paid_minor)} />
            <Card label="Plan allowance used" value={String(summary.allowance_used)} />
          </div>
        ) : null}

        {list.length ? (
          <ul className="space-y-2 rounded-2xl border border-border/60 bg-card p-3">
            {list.map((m) => (
              <li key={m.label}>
                <p className="flex justify-between gap-2 text-sm font-semibold">
                  <span>{m.label}</span>
                  <span className="tabular-nums">{m.limit === null ? `${m.used} · Unlimited` : `${m.used} of ${m.limit} this month`}</span>
                </p>
                {m.limit !== null ? <progress className="h-2 w-full accent-orange-500" value={Math.min(m.used, m.limit)} max={Math.max(m.limit, 1)} aria-label={m.label} /> : null}
                {meterState(m) === 'near' ? <p className="text-xs font-semibold text-orange-text">Nearly used up.</p> : null}
                {meterState(m) === 'full' ? <p className="text-xs font-semibold text-orange-text">Used up. <a className="underline" href={creditsHref}>Top up</a> to carry on.</p> : null}
              </li>
            ))}
          </ul>
        ) : null}

        {summary ? <Chart daily={summary.daily} /> : null}

        <div role="group" aria-label="Type" className="flex gap-2 overflow-x-auto pb-1">
          {KINDS.map(([key, label]) => (
            <button key={label} type="button" aria-pressed={query.kind === key} className={chip(query.kind === key)} onClick={() => setQuery((q) => ({ ...q, kind: key }))}>{label}</button>
          ))}
        </div>

        {failed ? <p role="alert" className="text-sm font-semibold text-notice-danger-text">That could not be loaded. Choose the range again.</p> : null}

        {waitingForDates ? null : rows === null ? (
          <Skeleton className="h-32 w-full" />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing in this time.</p>
        ) : (
          <>
            <ul className="divide-y divide-border rounded-2xl border border-border/60 bg-card">
              {rows.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-3 p-3">
                  <span>
                    <span className="block text-sm font-semibold">{rowTitle(r)}</span>
                    <span className="block text-xs text-muted-foreground">{lagosTime(r.occurred_at)}{r.quantity && r.quantity > 1 ? ` · ${r.quantity}` : ''}</span>
                  </span>
                  <span className="text-right text-sm font-bold tabular-nums">
                    {r.credits ? `${r.credits > 0 ? '+' : ''}${money(r.credits)}` : ''}
                    {r.balance_after !== null ? <span className="block text-xs font-normal text-muted-foreground">left {money(r.balance_after)}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {more ? <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={() => void loadMore()}>Show more</Button> : null}
            <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => void download()}>Download CSV</Button>
          </>
        )}
      </div>
    </div>
  );
}
