'use client';

import { useMemo, useState } from 'react';
import { Button, Sheet, cn } from '@askalert/ui';
import { FILTERS, SORTS, arrange, boardState, boardWords, chatWithVendor, saveVendor, shortlistVendor, type BoardState, type FilterKey, type SortKey, type VendorBoard, type VendorCardData } from '../../lib/app/vendor-cards';
import { sendToHref } from '../../lib/app/ask-vendor';
import { againHref } from '../../lib/app/request-again';
import { chatHref, navigateStatic } from '../../lib/app/static-nav';
import type { Quote } from '../../lib/app/types';
import { QuoteCard } from '../booking/quote-card';
import { CompareVendors } from './compare-vendors';
import { VendorCardSkeleton } from './vendor-card';
import { WorkPhotos } from './work-photos';

const MAX_COMPARE = 3;

/** Where the request stands, in one line and a bar. Counts only, never who. */
export function BoardStatus({ requestId, state, board }: { requestId: string; state: BoardState; board: VendorBoard | null }) {
  const only = board?.direct && !board.direct.opened_at ? board.direct : null;
  const words = only && (state === 'waiting' || state === 'searching')
    ? { title: `Sent to ${only.name}`, body: only.state === 'late' ? 'No answer yet.' : 'Waiting for their quote. We will tell you when it comes.' }
    : boardWords(state, board);
  const asked = board?.asked ?? 0;
  const live = state === 'searching' || state === 'waiting' || state === 'first' || state === 'some';
  return (
    <section aria-label="Progress" className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <div role="status">
        <p className="flex items-center gap-2 text-base font-extrabold text-foreground">
          {live ? <span className="size-2.5 shrink-0 rounded-full bg-orange-500 motion-safe:animate-pulse" aria-hidden /> : null}
          {words.title}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{words.body}</p>
      </div>
      {asked > 0 && live ? (
        <div className="mt-3 flex gap-1.5" aria-hidden>
          {Array.from({ length: Math.min(asked, 12) }, (_, i) => <span key={i} className={cn('h-1.5 flex-1 rounded-full', i < (board?.answered ?? 0) ? 'bg-orange-500' : 'bg-border')} />)}
        </div>
      ) : null}
      {board && board.withdrew > 0 ? <p className="mt-2 text-sm text-muted-foreground">{board.withdrew === 1 ? 'One vendor took their quote back.' : `${board.withdrew} vendors took their quotes back.`} You have paid nothing to them.</p> : null}
      {state === 'expired' || state === 'none' ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button href={againHref(requestId)}>{state === 'expired' ? 'Send it again' : 'Try another date'}</Button>
          <Button href={sendToHref(requestId)} variant="secondary">Ask a saved vendor</Button>
        </div>
      ) : null}
    </section>
  );
}

/** The quotes for one request: sort, filter, compare, shortlist, save, look at past work, chat, and select. */
export function QuotesBoard({ requestId, quotes, board, onSelect, onBoard, selectedId = null, acceptedId = null }: {
  requestId: string;
  quotes: readonly Quote[];
  board: VendorBoard | null;
  onSelect: (quote: Quote) => void;
  /** The quote whose next step is open, and the one the server has recorded as accepted. */
  selectedId?: string | null;
  acceptedId?: string | null;
  /** The cards changed here (saved or shortlisted). */
  onBoard: (next: VendorBoard) => void;
}) {
  const [sort, setSort] = useState<SortKey>('best');
  const [filters, setFilters] = useState<ReadonlySet<FilterKey>>(new Set());
  const [picked, setPicked] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [work, setWork] = useState<VendorCardData | null>(null);
  const [chatting, setChatting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cards = useMemo(() => new Map((board?.cards ?? []).map((c) => [c.vendor_id, c])), [board]);
  const shown = useMemo(() => arrange(quotes, cards, sort, filters), [quotes, cards, sort, filters]);
  const state = boardState(board, quotes.length);

  const mark = async (card: VendorCardData, key: 'saved' | 'shortlisted', on: boolean) => {
    if (!board) return;
    const put = (value: boolean) => onBoard({ ...board, cards: board.cards.map((c) => (c.vendor_id === card.vendor_id ? { ...c, [key]: value } : c)) });
    put(on);
    const res = key === 'saved' ? await saveVendor(card.vendor_id, on) : await shortlistVendor(requestId, card.vendor_id, on);
    if (!res.ok) {
      put(!on);
      setError(res.error);
    }
  };
  const chat = async (vendorId: string) => {
    setChatting(vendorId);
    const res = await chatWithVendor(requestId, vendorId);
    setChatting(null);
    if (res.ok) navigateStatic(chatHref(res.data));
    else setError(res.error);
  };
  const toggle = (key: FilterKey) => setFilters((now) => {
    const next = new Set(now);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  return (
    <div className="space-y-4">
      <BoardStatus requestId={requestId} state={state} board={board} />
      {quotes.length === 0 && (state === 'searching' || state === 'waiting') ? <><VendorCardSkeleton /><VendorCardSkeleton /></> : null}
      {quotes.length > 1 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="text-sm font-semibold text-foreground">
              Sort by
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="ml-2 min-h-11 rounded-xl border border-border bg-card px-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
            {picked.length > 1 ? <Button type="button" variant="secondary" onClick={() => setComparing(true)}>Compare {picked.length}</Button> : <p className="text-xs text-muted-foreground">Tick up to {MAX_COMPARE} to compare</p>}
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Show only">
            {FILTERS.map((f) => (
              <button key={f.value} type="button" aria-pressed={filters.has(f.value)} onClick={() => toggle(f.value)}
                className={cn('min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', filters.has(f.value) ? 'border-orange-500 bg-orange-500/15' : 'border-border bg-card')}>
                {f.label}
              </button>
            ))}
          </div>
          {sort === 'best' ? <p className="text-xs text-muted-foreground">Best match looks at ratings, finished jobs, area and reply time. Vendors cannot pay to be first, and none of them sees your budget.</p> : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
      {quotes.length > 0 && shown.length === 0 ? <p className="rounded-2xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">No vendor fits these filters. <button type="button" className="min-h-11 font-bold text-orange-text underline" onClick={() => setFilters(new Set())}>Show all</button></p> : null}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {shown.map((quote) => {
          const card = quote.vendorId ? cards.get(quote.vendorId) : undefined;
          const ticked = picked.includes(quote.id);
          return (
            <li key={quote.id}>
              <QuoteCard quote={quote} vendor={card} onSave={card ? (on) => void mark(card, 'saved', on) : undefined}
                actions={
                  <>
                    <Button type="button" className="min-h-11 w-full" variant={selectedId === quote.id ? 'secondary' : 'primary'} aria-pressed={selectedId === quote.id} disabled={acceptedId !== null && acceptedId !== quote.id} onClick={() => onSelect(quote)}>
                      {acceptedId === quote.id ? '✓ Vendor accepted. See next step' : selectedId === quote.id ? '✓ Vendor selected. See next step' : 'Select this vendor'}
                    </Button>
                    {card ? (
                      <div className="grid grid-cols-2 gap-2">
                        <Button type="button" variant="secondary" onClick={() => setWork(card)}>View work{card.work_photos ? ` (${card.work_photos})` : ''}</Button>
                        <Button type="button" variant="secondary" loading={chatting === card.vendor_id} onClick={() => void chat(card.vendor_id)}>Chat first</Button>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
                      {card ? <button type="button" aria-pressed={card.shortlisted} onClick={() => void mark(card, 'shortlisted', !card.shortlisted)} className="min-h-11 font-semibold text-orange-text underline underline-offset-2">{card.shortlisted ? 'On your shortlist' : 'Add to shortlist'}</button> : null}
                      {quotes.length > 1 ? (
                        <label className="flex min-h-11 items-center gap-2 text-foreground">
                          <input type="checkbox" className="size-5 accent-orange-500" checked={ticked} disabled={!ticked && picked.length >= MAX_COMPARE} onChange={() => setPicked(ticked ? picked.filter((p) => p !== quote.id) : [...picked, quote.id])} />
                          Compare
                        </label>
                      ) : null}
                    </div>
                  </>
                } />
            </li>
          );
        })}
      </ul>
      <CompareVendors open={comparing} onClose={() => setComparing(false)} cards={cards} quotes={quotes.filter((q) => picked.includes(q.id))} onSelect={(q) => { setComparing(false); onSelect(q); }} />
      <Sheet open={work !== null} onOpenChange={(next) => (next ? undefined : setWork(null))} title={work ? `Work by ${work.name}` : 'Work'}>
        {work ? <WorkPhotos vendorId={work.vendor_id} /> : null}
      </Sheet>
    </div>
  );
}
