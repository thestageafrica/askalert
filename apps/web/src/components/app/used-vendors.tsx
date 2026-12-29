'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { cn } from '@askalert/ui';
import { chosenQuoteId } from '../../lib/app/awaiting-payment';
import { requestHref } from '../../lib/app/static-nav';
import type { AppRequest } from '../../lib/app/types';
import { checkedLabel, loadBoard, type VendorCardData } from '../../lib/app/vendor-cards';
import { RatingLine, vendorHref } from '../vendor-card/vendor-card';
import { WorkPicture } from '../vendor-card/work-photos';
import { Avatar } from './avatar';
import { HomeHeading, homeCard } from './home-parts';

const SHOWN = 6;
type Used = { name: string; vendorId: string | null; requestId: string; service: string; at: string; times: number };

/** The people this buyer really paid, newest first, each once. A booking that was never paid or was cancelled does not count. */
export function usedVendors(requests: readonly AppRequest[]): Used[] {
  const found = new Map<string, Used>();
  for (const request of requests) {
    const booking = request.booking;
    if (!booking || booking.status === 'cancelled' || booking.status === 'awaiting_payment') continue;
    const chosen = request.quotes.find((q) => q.id === chosenQuoteId(request));
    const vendorId = chosen?.vendorAlias === booking.vendorName ? (chosen.vendorId ?? null) : null;
    const key = vendorId ?? booking.vendorName;
    const before = found.get(key);
    if (before) before.times += 1;
    else found.set(key, { name: booking.vendorName, vendorId, requestId: request.id, service: request.title || request.categoryName, at: booking.completedAt ?? booking.scheduledAt ?? request.createdAt, times: 1 });
  }
  return [...found.values()].slice(0, SHOWN);
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });

export function UsedVendors({ requests }: { requests: readonly AppRequest[] }) {
  const used = useMemo(() => usedVendors(requests), [requests]);
  const [cards, setCards] = useState<ReadonlyMap<string, VendorCardData>>(new Map());
  const wanted = used.map((u) => u.requestId).join(',');
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    // The same card the buyer saw on the request: the approved profile photo, ratings and checks.
    void Promise.all(wanted.split(',').map(async (id) => [id, await loadBoard(id)] as const)).then((all) => {
      if (!live) return;
      setCards(new Map(all.flatMap(([id, res]) => {
        const person = used.find((u) => u.requestId === id);
        const card = res.ok ? res.data.cards.find((c) => (person?.vendorId ? c.vendor_id === person.vendorId : c.name === person?.name)) : undefined;
        return card ? [[id, card] as const] : [];
      })));
    });
    return () => {
      live = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  if (used.length === 0) return null;

  return (
    <section aria-labelledby="recent-vendors-heading">
      <HomeHeading id="recent-vendors-heading" title="Vendors you have used" href="/app/saved/" link="Saved vendors" />
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-3 [scrollbar-width:none] lg:mx-0 lg:grid lg:grid-cols-3 lg:gap-4 lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
        {used.map((person) => {
          const card = cards.get(person.requestId);
          const checked = card ? checkedLabel(card) : null;
          return (
            <li key={person.requestId} className="w-72 shrink-0 snap-start lg:w-auto">
              <article className={cn(homeCard, 'flex h-full flex-col overflow-hidden')}>
                <div className="relative h-24 bg-gradient-to-br from-navy-900 to-navy-700">
                  {card?.work_cover ? <WorkPicture path={card.work_cover} alt="" className="size-full" /> : null}
                </div>
                <div className="flex flex-1 flex-col px-4 pb-4">
                  <Avatar name={card?.name ?? person.name} photoUrl={card?.avatar_url} size="lg" className="relative -mt-8 size-16 rounded-2xl text-lg ring-4 ring-card" />
                  <h3 className="mt-2 truncate text-base font-extrabold text-foreground">{card?.name ?? person.name}</h3>
                  {card ? <RatingLine rating={card.rating} /> : null}
                  {checked ? <p className="mt-1 text-xs font-bold text-foreground"><span aria-hidden className="text-success">✓ </span>{checked}</p> : null}
                  <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{person.service}, {day(person.at)}{person.times > 1 ? `. ${person.times} jobs with you.` : ''}</p>
                  <div className="mt-auto flex gap-2 pt-3">
                    {card ? <Link href={vendorHref(card.vendor_id)} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-orange-500 px-3 text-sm font-extrabold text-navy-900 transition hover:bg-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-950">See profile</Link> : null}
                    <Link href={requestHref(person.requestId)} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full border border-border px-3 text-sm font-bold text-foreground transition hover:border-orange-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Past job</Link>
                  </div>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
