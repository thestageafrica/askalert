'use client';

import { useEffect, useRef, useState } from 'react';
import { WINDOW_COPY as COPY, type WindowSide, type WindowState } from '@askalert/core';
import { Button, Sheet, cn } from '@askalert/ui';
import { closingTime, useWhatsAppWindow, useWindowCode, windowView, type WhatsAppWindow, type WindowTap, type WindowView } from '../../lib/app/whatsapp-window';
import { useWindowPreview } from '../../lib/app/window-preview';
import { getWhatsAppUrl, isWhatsAppPlaceholder } from '../../lib/site';
import { homeCard } from './home-parts';

const TONE: Record<WindowState, string> = { open: 'text-success', ending: 'text-warning', closed: 'text-muted-foreground' };

function WhatsAppMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3a9 9 0 0 0-7.7 13.6L3 21l4.5-1.2A9 9 0 1 0 12 3Z" />
      <path d="M9 8.2c-.9.7-1 1.9-.3 3.2a9 9 0 0 0 3.9 3.8c1.3.6 2.4.4 3.1-.5l-1.9-1.5-1 .6a6 6 0 0 1-2.4-2.4l.6-1L9 8.2Z" />
    </svg>
  );
}

function Ring({ view }: { view: WindowView }) {
  const r = 26;
  const round = 2 * Math.PI * r;
  return (
    <span className={cn('relative flex size-16 shrink-0 items-center justify-center', TONE[view.state])}>
      <svg viewBox="0 0 64 64" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="32" cy="32" r={r} fill="none" strokeWidth="5" className="stroke-border" />
        {view.share > 0 ? <circle cx="32" cy="32" r={r} fill="none" strokeWidth="5" stroke="currentColor" strokeLinecap="round" strokeDasharray={`${round * view.share} ${round}`} /> : null}
      </svg>
      {view.left ? <span className="text-sm font-extrabold tabular-nums text-foreground">{view.left}</span> : <WhatsAppMark />}
    </span>
  );
}

function WindowSheet({ side, open, view, window: w, onClose, tap, preview = false }: {
  side: WindowSide; open: boolean; view: WindowView; window: WhatsAppWindow; onClose: () => void; tap: (action: WindowTap) => Promise<boolean>; preview?: boolean;
}) {
  const words = COPY.sheet[side];
  const { code, failed, retry } = useWindowCode(side, open && !preview);
  const status = view.state !== 'closed' && w.closesAt !== null ? COPY.sheet.openUntil(closingTime(w.closesAt)) : view.closedHours === null ? COPY.sheet.never : COPY.sheet.closedAgo(view.closedHours);
  const notNow = () => {
    // Only a "no" to a closed window counts towards the waiting time.
    if (view.state === 'closed') void tap('dismissed');
    onClose();
  };
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) notNow(); }} title={words.title} className="motion-safe:animate-[window-sheet-up_.32s_ease-out]">
      <div className="space-y-4 text-center">
        <span className="relative mx-auto flex size-20 items-center justify-center text-success">
          <span aria-hidden className="absolute inset-1 rounded-full bg-success/25 motion-safe:animate-ping" />
          <span className="relative flex size-16 items-center justify-center rounded-full bg-success/20"><WhatsAppMark size={34} /></span>
        </span>
        <p className="text-sm leading-relaxed text-foreground">{words.text}</p>
        <p role="status" className="text-xs font-semibold text-muted-foreground">{status}</p>
        {preview
          ? <Button className="w-full" onClick={onClose}>{COPY.sheet.button}</Button>
          : code
            ? <Button href={getWhatsAppUrl(COPY.prefill(code))} target="_blank" rel="noopener noreferrer" className="w-full" onClick={() => void tap('opened')}>{COPY.sheet.button}</Button>
            : <Button className="w-full" disabled={!failed} onClick={retry}>{failed ? COPY.sheet.retry : COPY.sheet.getting}</Button>}
        {failed ? <p role="alert" className="text-sm text-danger">{COPY.sheet.failed}</p> : null}
        <p className="text-xs text-muted-foreground">{COPY.sheet.from}</p>
        <button type="button" onClick={notNow} className="min-h-11 w-full rounded-full text-sm font-bold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">{COPY.sheet.notNow}</button>
      </div>
    </Sheet>
  );
}

/** Opens and closes the pull-up. It closes by itself when their message arrives. */
function usePullUp(w: WhatsAppWindow | null, byItself: boolean): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  const asked = useRef(false);
  const last = useRef<string | null | undefined>(undefined);
  const pullUp = byItself && w?.pullUp === true;
  useEffect(() => {
    if (!pullUp || asked.current) return;
    asked.current = true;
    setOpen(true);
  }, [pullUp]);
  const message = w ? w.lastMessageAt : undefined;
  useEffect(() => {
    if (message === undefined) return;
    if (last.current !== undefined && last.current !== message) setOpen(false);
    last.current = message;
  }, [message]);
  return [open, setOpen];
}

/** The card at the top of both home screens. Nothing shows until the server says so. */
export function WhatsAppWindowCard({ side }: { side: WindowSide }) {
  const { window: w, now, tap } = useWhatsAppWindow(side);
  const [open, setOpen] = usePullUp(w, true);
  const preview = useWindowPreview();
  if (preview) return <WindowPreview side={side} start={preview} />;
  if (!w || w.card === 'none' || isWhatsAppPlaceholder()) return null;
  return <WindowCard side={side} window={w} now={now} tap={tap} open={open} setOpen={setOpen} />;
}

const STATES: ReadonlyArray<{ id: WindowState; label: string; hours: number }> = [
  { id: 'open', label: 'Open', hours: 14.5 }, { id: 'ending', label: 'Ending soon', hours: 1.75 }, { id: 'closed', label: 'Closed', hours: -5 },
];

/** For a super admin who opened the page with ?window_preview=. Made-up times: it reads nothing, saves nothing and does not open WhatsApp. */
export function WindowPreview({ side, start }: { side: WindowSide; start: WindowState }) {
  const [state, setState] = useState<WindowState>(start);
  const [open, setOpen] = useState(false);
  const [now] = useState(() => Date.now());
  const hours = STATES.find((s) => s.id === state)?.hours ?? 0;
  const pretend: WhatsAppWindow = { enabled: true, card: 'full', muted: false, lastMessageAt: null, closesAt: now + hours * 3_600_000, endingHours: 3, pullUp: false };
  return (
    <div className="space-y-3 rounded-2xl border border-dashed border-border p-3" data-testid="window-preview">
      <p className="text-xs font-semibold text-muted-foreground">Preview. Only you see this. Nothing is saved or sent.</p>
      <div role="group" aria-label="State to preview" className="flex flex-wrap gap-2">
        {STATES.map((s) => (
          <button key={s.id} type="button" aria-pressed={s.id === state} onClick={() => setState(s.id)}
            className={cn('min-h-11 rounded-full border px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', s.id === state ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground')}>{s.label}</button>
        ))}
        <button type="button" onClick={() => setOpen(true)} className="min-h-11 rounded-full border border-border bg-card px-4 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Show the pull-up</button>
      </div>
      <WindowCard side={side} window={pretend} now={now} tap={async () => true} open={open} setOpen={setOpen} preview />
    </div>
  );
}

function WindowCard({ side, window: w, now, tap, open, setOpen, preview = false }: {
  side: WindowSide; window: WhatsAppWindow; now: number; tap: (action: WindowTap) => Promise<boolean>; open: boolean; setOpen: (open: boolean) => void; preview?: boolean;
}) {
  const view = windowView(w, now);
  const sheet = <WindowSheet side={side} open={open} view={view} window={w} onClose={() => setOpen(false)} tap={tap} preview={preview} />;

  if (w.card === 'line') {
    return (
      <div className="flex min-h-11 items-center justify-between gap-3 px-1 text-sm">
        <span className={cn('flex min-w-0 items-center gap-2', TONE[view.state])}><WhatsAppMark size={18} /><span className="truncate text-muted-foreground">{view.state !== 'closed' && w.closesAt !== null ? COPY.line.open(closingTime(w.closesAt)) : COPY.line.closed}</span></span>
        <button type="button" onClick={() => setOpen(true)} className="min-h-11 shrink-0 px-2 font-bold text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">{COPY.line.button[view.state]}</button>
        {sheet}
      </div>
    );
  }
  const words = COPY.card[view.state];
  return (
    <section aria-label={words.title} className={cn(homeCard, 'flex flex-wrap items-center gap-4 p-4', view.state === 'ending' && 'border-warning', view.state === 'closed' && 'bg-card-muted')}>
      <Ring view={view} />
      <div className="min-w-0 flex-1 basis-44">
        <h2 className="text-base font-extrabold text-foreground">{words.title}</h2>
        {view.left ? <p className="sr-only">{COPY.left(view.left)}</p> : null}
        <p className="text-sm text-muted-foreground">{COPY.cardText[side][view.state]}</p>
      </div>
      <Button variant={view.state === 'open' ? 'secondary' : 'primary'} onClick={() => setOpen(true)} className="w-full sm:w-auto">{words.button}</Button>
      {sheet}
    </section>
  );
}

/** The line in both menus. */
export function WhatsAppWindowChip({ side }: { side: WindowSide }) {
  const { window: w, now, tap } = useWhatsAppWindow(side);
  const [open, setOpen] = usePullUp(w, false);
  if (!w || w.card === 'none' || isWhatsAppPlaceholder()) return null;
  const view = windowView(w, now);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <span className={TONE[view.state]}><WhatsAppMark size={18} /></span>
        {view.state !== 'closed' && w.closesAt !== null ? COPY.chip.open(closingTime(w.closesAt)) : COPY.chip.closed}
      </button>
      <WindowSheet side={side} open={open} view={view} window={w} onClose={() => setOpen(false)} tap={tap} />
    </>
  );
}
