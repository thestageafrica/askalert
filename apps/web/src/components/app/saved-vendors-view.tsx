'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@askalert/ui';
import { askHref, firstWord, offeredServices } from '../../lib/app/ask-vendor';
import { SAVED_SORTS, loadSavedVendors, saveVendor, sortSaved, type SavedSort, type VendorCardData } from '../../lib/app/vendor-cards';
import { useCatalogVersion } from '../../lib/catalog/catalog-sync';
import { SavedCard } from '../vendor-card/saved-card';
import { VendorCardSkeleton } from '../vendor-card/vendor-card';
import { AppHeader } from './app-header';
import { EmptyState } from './empty-state';
import { SendToSaved } from './send-to-saved';

const NOT_NOW = 'Not available now';
const select = 'min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** Vendors this buyer kept. With ?request=<id> it sends that ended request to one of them. */
export function SavedVendorsView() {
  const requestId = useSearchParams().get('request');
  const version = useCatalogVersion();
  const [items, setItems] = useState<VendorCardData[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [service, setService] = useState('');
  const [sort, setSort] = useState<SavedSort>('recent');
  const [removed, setRemoved] = useState<{ card: VendorCardData; at: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    const res = await loadSavedVendors();
    setError(res.ok ? null : res.error);
    setItems(res.ok ? res.data : null);
  }, []);
  useEffect(() => {
    void load();
    return () => window.clearTimeout(timer.current);
  }, [load]);

  const services = useMemo(() => {
    const found = new Map<string, string>();
    for (const card of items ?? []) for (const c of offeredServices(card.offers ?? {})) for (const s of c.services) found.set(`${c.slug}/${s.slug}`, s.name);
    return [...found].sort((a, b) => a[1].localeCompare(b[1]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, version]);
  const shown = useMemo(() => {
    const [category, slug] = service.split('/');
    const list = (items ?? []).filter((card) => !category || offeredServices(card.offers ?? {}).some((c) => c.slug === category && c.services.some((s) => s.slug === slug)));
    return sortSaved(list, sort);
  }, [items, service, sort]);

  const remove = async (card: VendorCardData) => {
    const at = (items ?? []).indexOf(card);
    setItems((now) => (now ?? []).filter((c) => c.vendor_id !== card.vendor_id));
    setRemoved({ card, at });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setRemoved(null), 8000);
    const res = await saveVendor(card.vendor_id, false);
    if (!res.ok) {
      putBack({ card, at });
      setError(res.error);
    }
  };
  const putBack = ({ card, at }: { card: VendorCardData; at: number }) => {
    setRemoved(null);
    setItems((now) => (now?.some((c) => c.vendor_id === card.vendor_id) ? now : [...(now ?? []).slice(0, at), card, ...(now ?? []).slice(at)]));
  };
  const undo = async () => {
    if (!removed) return;
    putBack(removed);
    const res = await saveVendor(removed.card.vendor_id, true);
    if (!res.ok) {
      setItems((now) => (now ?? []).filter((c) => c.vendor_id !== removed.card.vendor_id));
      setError(res.error);
    }
  };

  const cards = (render: (card: VendorCardData) => React.ReactNode) => (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">{shown.map((card) => <li key={card.vendor_id}>{render(card)}</li>)}</ul>
  );

  return (
    <div>
      <div className="lg:hidden"><AppHeader title="Saved vendors" subtitle={requestId ? 'Pick one. They get the same request.' : 'Vendors you liked, ready for next time.'} /></div>
      <div className="mx-auto max-w-3xl space-y-4 pb-24 pt-4">
        <h1 className="hidden text-3xl font-extrabold tracking-tight text-foreground lg:block">Saved vendors</h1>
        {error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
            <span>{error}</span>
            {items === null ? <Button type="button" variant="secondary" className="min-h-11" onClick={() => void load()}>Try again</Button> : null}
          </div>
        ) : null}
        {items && items.length > 1 ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-bold text-foreground">Service
              <select value={service} onChange={(e) => setService(e.target.value)} className={`mt-1 ${select}`}>
                <option value="">All services</option>
                {services.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-foreground">Sort by
              <select value={sort} onChange={(e) => setSort(e.target.value as SavedSort)} className={`mt-1 ${select}`}>
                {SAVED_SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          </div>
        ) : null}

        {items === null ? (error ? null : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-busy="true" aria-label="Loading saved vendors"><VendorCardSkeleton /><VendorCardSkeleton /></div>
        )) : items.length === 0 ? (
          <EmptyState title="No saved vendors yet" description="Tap the heart on a quote or on a vendor’s page. Next time you ask them in one tap." action={<div className="flex flex-wrap justify-center gap-2"><Button href="/app/new/" className="min-h-11">Ask for something</Button><Button href="/app/requests/" variant="secondary" className="min-h-11">See my requests</Button></div>} />
        ) : shown.length === 0 ? (
          <EmptyState title="No saved vendor does this" description="Choose another service." action={<Button type="button" variant="secondary" className="min-h-11" onClick={() => setService('')}>Show all</Button>} />
        ) : requestId ? (
          <SendToSaved requestId={requestId} render={(choose) => cards((card) => <SavedCard card={card} onRemove={() => void remove(card)} action={choose(card)} />)} />
        ) : (
          cards((card) => (
            <SavedCard card={card} onRemove={() => void remove(card)}
              action={card.can_ask && offeredServices(card.offers ?? {}).length > 0 ? { label: `Ask ${firstWord(card.name)}`, href: askHref(card.vendor_id) } : { closed: NOT_NOW }} />
          ))
        )}
      </div>
      {removed ? (
        <div role="status" className="fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 lg:bottom-6">
          <div className="flex w-full max-w-md items-center justify-between gap-3 rounded-2xl border border-border bg-card py-2 pl-4 pr-2 shadow-lg">
            <span className="min-w-0 truncate text-sm font-semibold text-foreground">Removed {removed.card.name}</span>
            <button type="button" onClick={() => void undo()} className="min-h-11 shrink-0 rounded-xl px-4 text-sm font-extrabold text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Undo</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
