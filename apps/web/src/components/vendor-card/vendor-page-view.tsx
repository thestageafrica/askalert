'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { askHref, firstWord, offeredServices } from '../../lib/app/ask-vendor';
import { checkedLabel, loadVendorPage, replyText, saveVendor, softMarks, type VendorPage } from '../../lib/app/vendor-cards';
import { AppHeader } from '../app/app-header';
import { Avatar } from '../app/avatar';
import { EmptyState } from '../app/empty-state';
import { ReviewList } from './reviews';
import { RatingLine, VendorCardSkeleton } from './vendor-card';
import { WorkPhotos } from './work-photos';

const chip = 'inline-flex min-h-7 items-center rounded-full bg-card-muted px-2.5 text-xs font-semibold text-foreground';
type Tab = 'work' | 'ratings' | 'about';

/** A vendor as buyers see them: who they are, then their work, ratings and what they offer. */
export function VendorPageView({ vendorId }: { vendorId: string }) {
  const [page, setPage] = useState<VendorPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [end, setEnd] = useState(false);
  const [tab, setTab] = useState<Tab>('work');

  const load = useCallback(async () => {
    const res = await loadVendorPage(vendorId);
    if (!res.ok) return setError(res.error);
    setError(null);
    setPage(res.data);
    setEnd(res.data.reviews.length < 10);
  }, [vendorId]);
  useEffect(() => {
    void load();
  }, [load]);

  const older = async () => {
    const last = page?.reviews.at(-1);
    if (!page || !last) return;
    const res = await loadVendorPage(vendorId, last.at);
    if (!res.ok) return setError(res.error);
    setPage({ ...page, reviews: [...page.reviews, ...res.data.reviews] });
    setEnd(res.data.reviews.length < 10);
  };
  const save = async (on: boolean) => {
    if (!page) return;
    setPage({ ...page, card: { ...page.card, saved: on } });
    const res = await saveVendor(vendorId, on);
    if (!res.ok) {
      setError(res.error);
      setPage({ ...page, card: { ...page.card, saved: !on } });
    }
  };

  if (!page) {
    return (
      <div className="mx-auto max-w-3xl">
        <AppHeader title="Vendor" subtitle="Past work and ratings" />
        <div className="py-5">
          {error ? <EmptyState title="We could not open this vendor" description={error} action={<div className="flex flex-wrap justify-center gap-2"><Button type="button" className="min-h-11" onClick={() => void load()}>Try again</Button><Button href="/app/saved/" variant="secondary" className="min-h-11">Saved vendors</Button></div>} /> : <VendorCardSkeleton />}
        </div>
      </div>
    );
  }
  const { card } = page;
  const checked = checkedLabel(card);
  const offered = offeredServices(page.offers ?? {});
  const tabs: Array<[Tab, string]> = [['work', card.work_photos > 0 ? `Work (${card.work_photos})` : 'Work'], ['ratings', card.rating.count > 0 ? `Ratings (${card.rating.count})` : 'Ratings'], ['about', 'About']];
  const canAsk = page.can_ask === true && offered.length > 0;
  return (
    <div className="mx-auto max-w-3xl pb-28">
      <div className="lg:hidden"><AppHeader title={card.name} subtitle="Past work and ratings" /></div>
      <section aria-label={card.name} className="mt-4 rounded-[1.75rem] border border-border/70 bg-card p-5 shadow-sm">
        <div className="flex items-start gap-4">
          <Avatar name={card.name} photoUrl={card.avatar_url} size="xl" />
          <div className="min-w-0 flex-1">
            <h1 className="break-words text-xl font-extrabold tracking-tight text-foreground">{card.name}</h1>
            <RatingLine rating={card.rating} className="mt-1" />
            {replyText(card.reply_minutes) ? <p className="mt-1 text-sm text-muted-foreground">{replyText(card.reply_minutes)}</p> : null}
          </div>
          <button type="button" aria-pressed={card.saved} aria-label={card.saved ? `Remove ${card.name} from saved vendors` : `Save ${card.name} for next time`} onClick={() => void save(!card.saved)}
            className={cn('-mr-2 -mt-2 flex size-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', card.saved ? 'text-orange-text' : 'text-muted-foreground')}>
            <span aria-hidden>{card.saved ? '♥' : '♡'}</span>
          </button>
        </div>
        <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="About this vendor">
          {checked ? <li className={cn(chip, 'bg-success/15')}><span aria-hidden className="mr-1">✓</span>{checked}</li> : null}
          {card.jobs_done > 0 ? <li className={chip}>{card.jobs_done} {card.jobs_done === 1 ? 'job' : 'jobs'} done</li> : null}
          {card.open_today ? <li className={chip}>Open today</li> : null}
        </ul>
      </section>

      <div role="tablist" aria-label="Vendor" className="sticky top-0 z-10 mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-border/70 bg-card p-1">
        {tabs.map(([id, name]) => (
          <button key={id} id={`tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls="vendor-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? 2 : 0;
              if (!step) return;
              const next = tabs[(tabs.findIndex(([t]) => t === id) + step) % 3]![0];
              setTab(next);
              document.getElementById(`tab-${next}`)?.focus();
            }}
            className={cn('min-h-11 rounded-xl px-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', tab === id ? 'bg-orange-500 text-navy-900' : 'text-foreground hover:bg-card-muted')}>
            {name}
          </button>
        ))}
      </div>

      <div id="vendor-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="pt-4">
        {error ? <p role="alert" className="mb-3 text-sm font-semibold text-danger">{error}</p> : null}
        {tab === 'work' ? <WorkPhotos vendorId={vendorId} /> : null}
        {tab === 'ratings' ? (
          <div className="rounded-[1.5rem] border border-border/70 bg-card p-4">
            <ReviewList reviews={page.reviews} />
            {!end ? <Button type="button" variant="secondary" className="mt-2 min-h-11 w-full" onClick={() => void older()}>Older ratings</Button> : null}
          </div>
        ) : null}
        {tab === 'about' ? (
          <div className="space-y-4 rounded-[1.5rem] border border-border/70 bg-card p-4 text-sm">
            <p className="whitespace-pre-line break-words text-foreground">{softMarks(page.about) || 'This vendor has not written about their work yet.'}</p>
            {offered.map((c) => (
              <div key={c.slug}>
                <h2 className="font-extrabold text-foreground">{c.name}</h2>
                <p className="mt-1 text-muted-foreground">{c.services.map((s) => s.name).join(', ')}</p>
              </div>
            ))}
            {card.areas.length > 0 ? <div><h2 className="font-extrabold text-foreground">Works in</h2><p className="mt-1 text-muted-foreground">{card.areas.join(', ')}</p></div> : null}
            {page.joined ? <p className="text-muted-foreground">On AskAlert since {new Date(page.joined).toLocaleDateString('en-NG', { month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' })}</p> : null}
          </div>
        ) : null}
      </div>

      {page.can_ask === undefined ? null : (
        <div className="fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 px-4 lg:bottom-4">
          <div className="mx-auto max-w-3xl rounded-3xl border border-border/70 bg-card/95 p-2 shadow-lg backdrop-blur">
            {canAsk ? <Button href={askHref(vendorId)} className="min-h-12 w-full">Ask {firstWord(card.name)}</Button> : <p className="flex min-h-12 items-center justify-center text-sm font-bold text-muted-foreground">Not available now</p>}
          </div>
        </div>
      )}
    </div>
  );
}
