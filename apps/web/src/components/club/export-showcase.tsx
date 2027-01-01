'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { countOf } from '@askalert/core';
import { Input, Skeleton, cn } from '@askalert/ui';
import { clubCall, clubRead, itemHref, showcaseSchema, type Showcase } from '../../lib/app/club';
import { homeCard } from '../app/home-parts';
import { ClubPicture } from './club-picture';

const LIST = '/app/club/export/';
const ON_HOME = 6;
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
type Item = Showcase['items'][number];

function Card({ item, open }: { item: Item; open: boolean }) {
  return (
    <li className="min-w-0">
      <Link href={itemHref(item.product_id)} className={cn(homeCard, 'relative flex h-full flex-col overflow-hidden transition hover:border-orange-500/60', FOCUS)}>
        <ClubPicture image={item.cover} alt="" className="h-[90px] w-full" />
        {open ? null : <span className="absolute left-2 top-2 rounded-full bg-surface px-2 py-0.5 text-[11px] font-bold text-navy-900">Coming soon</span>}
        <span className="block p-3">
          <span className="block truncate text-xs text-muted-foreground">{[item.category, item.origin_state, item.demo ? 'demonstration' : ''].filter(Boolean).join(' · ')}</span>
          <span className="mt-0.5 line-clamp-2 break-words text-sm font-medium leading-snug text-foreground">{item.name}</span>
          <span className="mt-1 block text-xs text-muted-foreground">Min. order {countOf(item.min_units, item.unit_label)}</span>
        </span>
      </Link>
    </li>
  );
}

function Pills({ names, chosen, onChoose }: { names: readonly string[]; chosen: string | null; onChoose: (name: string | null) => void }) {
  if (names.length === 0) return null;
  return (
    <div role="group" aria-label="Categories" className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:px-0 [&::-webkit-scrollbar]:hidden">
      {[null, ...names].map((name) => (
        <button key={name ?? ''} type="button" aria-pressed={chosen === name} onClick={() => onChoose(name)}
          className={cn('min-h-11 shrink-0 rounded-full border px-4 text-sm font-bold', FOCUS, chosen === name ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground')}>{name ?? 'All'}</button>
      ))}
    </div>
  );
}

/** Saves the wish to be told. Nothing is sent now. */
function TellMe({ watching, className }: { watching: boolean; className?: string }) {
  const [on, setOn] = useState(watching);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async () => {
    setBusy(true);
    const res = await clubCall('club_export_watch', { p_on: !on });
    setBusy(false);
    setError(res.error);
    if (!res.error) setOn(!on);
  };
  return (
    <div className={cn('text-center text-sm', className)}>
      <p role="status" className={on ? 'font-semibold text-foreground' : 'sr-only'}>{on ? 'We will tell you in the app when Export opens.' : ''}</p>
      <button type="button" disabled={busy} onClick={() => void change()} className={cn('min-h-11 rounded-lg px-3 font-bold text-orange-text disabled:opacity-60', FOCUS)}>{on ? 'Stop telling me' : 'Tell me when Export opens'}</button>
      {error ? <p role="alert" className="font-semibold text-danger">{error}</p> : null}
    </div>
  );
}

function Head({ open, all, level: Title }: { open: boolean; all: boolean; level: 'h1' | 'h2' }) {
  return (
    <div className="rounded-3xl bg-navy-950 p-5 text-surface shadow-lg dark:border dark:border-border/60">
      <p className="text-xs font-bold uppercase tracking-widest text-orange-400">Ivy Club · Export</p>
      <div className="flex items-center justify-between gap-3">
        <Title id="export-heading" className="text-xl font-extrabold tracking-tight">Made in Nigeria</Title>
        {all ? <Link href={LIST} aria-label="See all Export products" className={cn('inline-flex min-h-11 shrink-0 items-center rounded-lg px-1 text-sm font-bold text-orange-400', FOCUS)}>See all</Link> : null}
      </div>
      {open ? null : <p className="text-sm text-surface/80">Coming soon. Look around, nothing is sold yet.</p>}
    </div>
  );
}

const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4';

export function ExportSection({ data }: { data: Showcase }) {
  const [category, setCategory] = useState<string | null>(null);
  if (!data.on || !data.home || data.items.length === 0) return null;
  const items = data.items.filter((item) => !category || item.category === category).slice(0, ON_HOME);
  return (
    <section aria-labelledby="export-heading" className="space-y-3">
      <Head open={data.open} all level="h2" />
      <Pills names={data.categories} chosen={category} onChoose={setCategory} />
      <ul className={GRID}>
        {items.map((item) => <Card key={item.product_id} item={item} open={data.open} />)}
        <li className={items.length % 2 ? '' : 'col-span-2 sm:col-span-1'}>
          <Link href={LIST} className={cn(homeCard, 'flex h-full min-h-14 items-center justify-center p-3 text-center text-sm font-bold text-orange-text transition hover:border-orange-500/60', FOCUS)}>See all {data.total}</Link>
        </li>
      </ul>
      {data.open ? null : <TellMe watching={data.watching} />}
    </section>
  );
}

/** On the buyer home screen. Shows nothing until the server says this part is on and has something in it. */
export function ExportHomeEntry() {
  const [data, setData] = useState<Showcase | null>(null);
  useEffect(() => {
    let live = true;
    void clubRead(showcaseSchema, 'club_export_showcase', { p_limit: 24 }).then((found) => live && setData(found));
    return () => {
      live = false;
    };
  }, []);
  return data ? <ExportSection data={data} /> : null;
}

export function ExportListBody({ data }: { data: Showcase }) {
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  if (!data.on) return <p className={cn(homeCard, 'p-5 text-sm text-foreground')}>Ivy Club Export is not on show now.</p>;
  const words = query.trim().toLowerCase();
  const items = data.items.filter((item) => (!category || item.category === category) && (!words || `${item.name} ${item.category} ${item.origin_state ?? ''}`.toLowerCase().includes(words)));
  return (
    <div className="space-y-4">
      <Head open={data.open} all={false} level="h1" />
      {data.open ? null : <TellMe watching={data.watching} className={cn(homeCard, 'p-3')} />}
      {data.items.length ? (
        <>
          <Input label="Search products" type="search" value={query} maxLength={60} onChange={(event) => setQuery(event.target.value)} />
          <Pills names={data.categories} chosen={category} onChoose={setCategory} />
        </>
      ) : null}
      <p role="status" className="text-sm text-muted-foreground">{items.length ? countOf(items.length, 'product') : data.items.length ? 'No product matches. Try another word or category.' : 'No products are on show yet.'}</p>
      <ul className={GRID}>{items.map((item) => <Card key={item.product_id} item={item} open={data.open} />)}</ul>
    </div>
  );
}

export function ExportListView() {
  const [state, setState] = useState<{ data: Showcase | null } | null>(null);
  useEffect(() => {
    let live = true;
    void clubRead(showcaseSchema, 'club_export_showcase', { p_limit: 200 }).then((data) => live && setState({ data }));
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="space-y-4 py-4 lg:py-0">
      {!state ? <div aria-busy="true" className="space-y-3"><Skeleton className="h-28 w-full rounded-3xl" /><Skeleton className="h-64 w-full rounded-3xl" /></div> : null}
      {state && !state.data ? <p role="alert" className={cn(homeCard, 'p-5 text-sm font-semibold text-foreground')}>The products did not load. Check your connection and open this page again.</p> : null}
      {state?.data ? <ExportListBody data={state.data} /> : null}
    </div>
  );
}
