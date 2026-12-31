'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { countOf } from '@askalert/core';
import { cn } from '@askalert/ui';
import { useAppLimit } from '../../lib/app/app-limits';
import { askHref } from '../../lib/app/ask-vendor';
import { usedVendors } from '../../lib/app/buyer-jobs';
import type { AppRequest } from '../../lib/app/types';
import { checkedLabel, loadBoard, type VendorCardData } from '../../lib/app/vendor-cards';
import { vendorHref } from '../vendor-card/vendor-card';
import { WorkPicture } from '../vendor-card/work-photos';
import { Avatar } from './avatar';
import { HomeHeading, homeCard } from './home-parts';
import { PastJobsSheet } from './past-jobs-sheet';

const button = 'inline-flex min-h-11 flex-1 items-center justify-center rounded-full px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** "5.0 · 2 ratings · ID checked" */
function about(card: VendorCardData): string {
  const { average, count } = card.rating;
  const rating = average === null ? (count ? `New on AskAlert · ${countOf(count, 'rating')}` : 'New on AskAlert') : `${average.toFixed(1)} · ${countOf(count, 'rating')}`;
  return [rating, checkedLabel(card)].filter(Boolean).join(' · ');
}

export function UsedVendors({ requests }: { requests: readonly AppRequest[] }) {
  const all = useMemo(() => usedVendors(requests), [requests]);
  // Set in Admin, Usage costs and limits. 6 until it is read.
  const shown = useAppLimit('home_vendors_max') ?? 6;
  const used = all.slice(0, shown);
  const [cards, setCards] = useState<ReadonlyMap<string, VendorCardData>>(new Map());
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  const wanted = used.map((u) => `${u.requestId}:${u.vendorId}`).join(',');
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    // The same card the buyer saw on the request: the approved profile photo, ratings and checks.
    void Promise.all(wanted.split(',').map(async (pair) => {
      const [requestId = '', vendorId = ''] = pair.split(':');
      const res = await loadBoard(requestId);
      const card = res.ok ? res.data.cards.find((c) => c.vendor_id === vendorId) : undefined;
      return card ? [[vendorId, card] as const] : [];
    })).then((found) => live && setCards(new Map(found.flat())));
    return () => {
      live = false;
    };
  }, [wanted]);
  if (used.length === 0) return null;

  return (
    <section aria-labelledby="recent-vendors-heading">
      <HomeHeading id="recent-vendors-heading" title="Vendors you have used" href="/app/saved/" link={all.length > shown ? 'See all' : 'Saved vendors'} />
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-3 [scrollbar-width:none] lg:mx-0 lg:grid lg:grid-cols-3 lg:gap-4 lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
        {used.map((person) => {
          const card = cards.get(person.vendorId);
          const name = card?.name ?? person.name;
          return (
            <li key={person.vendorId} className="w-72 shrink-0 snap-start lg:w-auto">
              <article className={cn(homeCard, 'flex h-full flex-col overflow-hidden')}>
                <Link href={vendorHref(person.vendorId)} className="block flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500">
                  <span className="block h-24 bg-gradient-to-br from-navy-900 to-navy-700">
                    {card?.work_cover ? <WorkPicture path={card.work_cover} alt="" className="size-full" /> : null}
                  </span>
                  <span className="block px-4">
                    <Avatar name={name} photoUrl={card?.avatar_url} size="lg" className="relative -mt-8 size-16 rounded-2xl text-lg ring-4 ring-card" />
                    <span className="mt-2 block truncate text-base font-extrabold text-foreground">{name}</span>
                    {/* One line kept free, so the card does not grow when the answer arrives. */}
                    <span className="mt-0.5 block min-h-5 truncate text-sm text-muted-foreground">{card ? about(card) : ''}</span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">{countOf(person.jobs, 'job')} with you · {person.when}</span>
                  </span>
                </Link>
                <div className="flex gap-2 p-4 pt-3">
                  <Link href={askHref(person.vendorId)} className={cn(button, 'bg-orange-500 font-extrabold text-navy-900 transition hover:bg-orange-400')}>Ask again</Link>
                  <button type="button" aria-haspopup="dialog" onClick={() => setOpen({ id: person.vendorId, name })} className={cn(button, 'border border-border font-bold text-foreground transition hover:border-orange-500/60')}>Past jobs ({person.jobs})</button>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
      <PastJobsSheet vendor={open} requests={requests} onClose={() => setOpen(null)} />
    </section>
  );
}
