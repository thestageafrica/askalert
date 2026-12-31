'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { WINDOW_COPY as COPY, type WindowSide, type WindowState } from '@askalert/core';
import { Button, Sheet, cn } from '@askalert/ui';
import { closingTime, useShownBefore, useWhatsAppWindow, useWindowCode, windowView, type WhatsAppWindow, type WindowTap, type WindowView } from '../../lib/app/whatsapp-window';
import { useWindowPreview } from '../../lib/app/window-preview';
import { getWhatsAppUrl, isWhatsAppPlaceholder } from '../../lib/site';
import { homeCard } from './home-parts';

const PLAIN = 'min-h-11 rounded-full border border-border bg-card px-4 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
/** Room for the longest words of the big card at 360 px. */
const FULL_HEIGHT = 'min-h-[12.25rem] sm:min-h-24';

/** One line with the timer. The same height in every state. */
const STRIP = 'min-h-[3.75rem]';

/** The big card is for the one moment that needs an answer: alerts are about to stop. Otherwise one line is enough. */
const needsDecision = (w: WhatsAppWindow, now: number): boolean => w.card === 'full' && windowView(w, now).state === 'ending';

const TONE: Record<WindowState, string> = { open: 'text-success', ending: 'text-warning', closed: 'text-muted-foreground' };

function WhatsAppMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3a9 9 0 0 0-7.7 13.6L3 21l4.5-1.2A9 9 0 1 0 12 3Z" />
      <path d="M9 8.2c-.9.7-1 1.9-.3 3.2a9 9 0 0 0 3.9 3.8c1.3.6 2.4.4 3.1-.5l-1.9-1.5-1 .6a6 6 0 0 1-2.4-2.4l.6-1L9 8.2Z" />
    </svg>
  );
}

function Ring({ view, small = false }: { view: WindowView; small?: boolean }) {
  const r = 26;
  const round = 2 * Math.PI * r;
  return (
    <span className={cn('relative flex shrink-0 items-center justify-center', small ? 'size-11' : 'size-16', TONE[view.state])}>
      <svg viewBox="0 0 64 64" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="32" cy="32" r={r} fill="none" strokeWidth="5" className="stroke-border" />
        {view.share > 0 ? <circle cx="32" cy="32" r={r} fill="none" strokeWidth="5" stroke="currentColor" strokeLinecap="round" strokeDasharray={`${round * view.share} ${round}`} /> : null}
      </svg>
      {view.left ? <span className={cn('font-extrabold tabular-nums text-foreground', small ? 'text-[11px]' : 'text-sm')}>{view.left}</span> : <WhatsAppMark size={small ? 18 : 22} />}
    </span>
  );
}

/** Three short steps, the message itself, and one button. When their message arrives it turns into "You're all set" by itself. */
function WindowSheet({ side, open, view, window: w, now, onClose, tap, preview = false, done }: {
  side: WindowSide; open: boolean; view: WindowView; window: WhatsAppWindow; now: number; onClose: () => void; tap: (action: WindowTap) => Promise<boolean>; preview?: boolean; done: boolean;
}) {
  const words = COPY.sheet[side];
  const real = useWindowCode(side, open && !preview && !done);
  const code = preview ? 'K7Q2M' : real.code;
  const until = w.closesAt !== null ? COPY.sheet.openUntil(closingTime(w.closesAt, now)) : null;
  const status = view.state !== 'closed' && until ? until : view.closedHours === null ? COPY.sheet.never : COPY.sheet.closedAgo(view.closedHours);
  const notNow = () => {
    // Only a "no" to a closed window counts towards the waiting time.
    if (view.state === 'closed' && !done) void tap('dismissed');
    onClose();
  };
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) notNow(); }} title={done ? COPY.sheet.done : words.title} className="motion-safe:animate-[window-sheet-up_.32s_ease-out]">
      {done ? (
        <div role="status" className="space-y-4 text-center">
          <span className="mx-auto flex size-20 items-center justify-center rounded-full bg-success/15 text-success motion-safe:animate-[window-pop_.4s_ease-out]">
            <svg viewBox="0 0 24 24" className="size-11" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m5 12.5 4.5 4.5L19 7.5" pathLength={1} strokeDasharray={1} className="motion-safe:animate-[window-tick_.45s_.15s_ease-out_backwards]" />
            </svg>
          </span>
          <p className="text-sm text-foreground">{COPY.sheet.doneText}</p>
          <p className="text-3xl font-extrabold tabular-nums text-foreground">{COPY.left(view.left)}</p>
          {until ? <p className="text-sm text-muted-foreground">{until}</p> : null}
          <Button className="w-full" onClick={onClose}>{COPY.sheet.close}</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <ol className="space-y-3">
            {words.steps.map((step, i) => (
              <li key={step} className="flex items-center gap-3 text-sm font-semibold text-foreground">
                <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-orange-500 text-sm font-extrabold text-navy-900">{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>
          <figure className="rounded-2xl bg-card-muted p-3">
            <figcaption className="text-xs font-semibold text-muted-foreground">{COPY.sheet.message}</figcaption>
            <p className="ml-auto mt-2 flex min-h-11 w-fit max-w-full items-center rounded-2xl rounded-tr-sm bg-success/15 px-3 py-2 text-sm text-foreground">
              {code ? COPY.prefill(code) : real.failed ? '…' : COPY.sheet.getting}
            </p>
          </figure>
          {preview
            ? <Button className="w-full" onClick={onClose}>{COPY.sheet.button}</Button>
            : code
              ? <Button href={getWhatsAppUrl(COPY.prefill(code))} target="_blank" rel="noopener noreferrer" className="w-full" onClick={() => void tap('opened')}>{COPY.sheet.button}</Button>
              : <Button className="w-full" disabled={!real.failed} onClick={real.retry}>{real.failed ? COPY.sheet.retry : COPY.sheet.button}</Button>}
          {real.failed ? <p role="alert" className="text-center text-sm font-semibold text-notice-danger-text">{COPY.sheet.failed}</p> : null}
          <p role="status" className="text-center text-xs text-muted-foreground">{status}. {COPY.sheet.from}</p>
          <button type="button" onClick={notNow} className="min-h-11 w-full rounded-full text-sm font-bold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">{COPY.sheet.notNow}</button>
        </div>
      )}
    </Sheet>
  );
}

type PullUp = { open: boolean; done: boolean; setOpen: (open: boolean) => void };

/** Opens and closes the pull-up. While it is open, their message arriving turns it into the "all set" state. */
function usePullUp(w: WhatsAppWindow | null, byItself: boolean): PullUp {
  const [open, setOpenState] = useState(false);
  const [done, setDone] = useState(false);
  const asked = useRef(false);
  const last = useRef<string | null | undefined>(undefined);
  const setOpen = useCallback((next: boolean) => {
    if (next) setDone(false);
    setOpenState(next);
  }, []);
  const pullUp = byItself && w?.pullUp === true;
  useEffect(() => {
    if (!pullUp || asked.current) return;
    asked.current = true;
    setOpen(true);
  }, [pullUp, setOpen]);
  const message = w ? w.lastMessageAt : undefined;
  useEffect(() => {
    if (message === undefined) return;
    if (last.current !== undefined && last.current !== message) setDone(true);
    last.current = message;
  }, [message]);
  return { open, done, setOpen };
}

/** The card at the top of both home screens. Nothing shows until the server says so. */
export function WhatsAppWindowCard({ side, onChannel }: { side: WindowSide; /** Told whether the Channel invitation should show, further down the page. */ onChannel?: (show: boolean) => void }) {
  const { window: w, now, tap } = useWhatsAppWindow(side);
  const channel = w?.channel === true;
  useEffect(() => onChannel?.(channel), [channel, onChannel]);
  const pull = usePullUp(w, true);
  const preview = useWindowPreview();
  const seen = useShownBefore(side, w ? (w.card === 'none' ? 'none' : needsDecision(w, now) ? 'full' : 'line') : null);
  if (preview) return <WindowPreview side={side} start={preview} />;
  if (isWhatsAppPlaceholder()) return null;
  // The place is kept from the first paint for someone who had the card last time, so the page does not jump.
  if (!w) return seen === 'none' ? null : <div aria-hidden data-testid="window-place" className={cn(seen === 'full' ? cn(homeCard, FULL_HEIGHT, 'bg-card-muted motion-safe:animate-pulse') : cn(homeCard, STRIP, 'bg-card-muted motion-safe:animate-pulse'))} />;
  if (w.card === 'none') return null;
  return <WindowCard side={side} window={w} now={now} tap={tap} pull={pull} />;
}

const STATES: ReadonlyArray<{ id: WindowState; label: string; hours: number }> = [
  { id: 'open', label: 'Open', hours: 14.5 }, { id: 'ending', label: 'Ending soon', hours: 1.75 }, { id: 'closed', label: 'Closed', hours: -5 },
];

/** For a super admin who opened the page with ?window_preview=. Made-up times: it reads nothing, saves nothing and does not open WhatsApp. */
export function WindowPreview({ side, start }: { side: WindowSide; start: WindowState }) {
  const [state, setState] = useState<WindowState>(start);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [now] = useState(() => Date.now());
  const hours = STATES.find((s) => s.id === state)?.hours ?? 0;
  const pretend: WhatsAppWindow = { enabled: true, card: 'full', muted: false, lastMessageAt: null, closesAt: now + (done ? 24 : hours) * 3_600_000, endingHours: 3, pullUp: false, channel: false };
  return (
    <div className="space-y-3 rounded-2xl border border-dashed border-border p-3" data-testid="window-preview">
      <p className="text-xs font-semibold text-muted-foreground">Preview. Only you see this. Nothing is saved or sent.</p>
      <div role="group" aria-label="State to preview" className="flex flex-wrap gap-2">
        {STATES.map((s) => (
          <button key={s.id} type="button" aria-pressed={s.id === state} onClick={() => { setDone(false); setState(s.id); }}
            className={cn('min-h-11 rounded-full border px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', s.id === state ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground')}>{s.label}</button>
        ))}
        <button type="button" onClick={() => { setDone(false); setOpen(true); }} className={PLAIN}>Show the pull-up</button>
        <button type="button" onClick={() => { setState('open'); setDone(true); setOpen(true); }} className={PLAIN}>Show the success</button>
      </div>
      <WindowCard side={side} window={pretend} now={now} tap={async () => true} pull={{ open, done, setOpen }} preview />
    </div>
  );
}

function WindowCard({ side, window: w, now, tap, pull, preview = false }: {
  side: WindowSide; window: WhatsAppWindow; now: number; tap: (action: WindowTap) => Promise<boolean>; pull: PullUp; preview?: boolean;
}) {
  const { open, setOpen, done } = pull;
  const view = windowView(w, now);
  const sheet = <WindowSheet side={side} open={open} done={done} now={now} view={view} window={w} onClose={() => setOpen(false)} tap={tap} preview={preview} />;

  if (!needsDecision(w, now)) {
    const off = view.state === 'closed';
    return (
      <section aria-label="WhatsApp alerts" className={cn(homeCard, STRIP, 'flex items-center gap-3 py-1.5 pl-3 pr-2')}>
        <Ring view={view} small />
        <p className="min-w-0 flex-1 text-sm leading-tight">
          <span className="block truncate font-extrabold text-foreground">{off ? COPY.line.closed : COPY.card.open.title}</span>
          {off ? null : <span className="block truncate text-xs text-muted-foreground">{COPY.strip[side]}</span>}
          {view.left ? <span className="sr-only">{COPY.left(view.left)}</span> : null}
        </p>
        <button type="button" onClick={() => setOpen(true)} className="min-h-11 shrink-0 rounded-full px-3 text-sm font-bold text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">{COPY.line.button[view.state]}</button>
        {sheet}
      </section>
    );
  }
  const words = COPY.card[view.state];
  return (
    <section aria-label={words.title} className={cn(homeCard, FULL_HEIGHT, 'flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center', 'border-warning')}>
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <Ring view={view} />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-extrabold leading-snug text-foreground">{words.title}</h2>
          {view.left ? <p className="sr-only">{COPY.left(view.left)}</p> : null}
          <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{COPY.cardText[side][view.state]}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button onClick={() => setOpen(true)} className="flex-1 px-4 sm:flex-none">{words.button}</Button>
      </div>
      {sheet}
    </section>
  );
}

/** The line in both menus. */
export function WhatsAppWindowChip({ side }: { side: WindowSide }) {
  const { window: w, now, tap } = useWhatsAppWindow(side);
  const { open, done, setOpen } = usePullUp(w, false);
  if (!w || w.card === 'none' || isWhatsAppPlaceholder()) return null;
  const view = windowView(w, now);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <span className={TONE[view.state]}><WhatsAppMark size={18} /></span>
        {view.state !== 'closed' && w.closesAt !== null ? COPY.chip.open(closingTime(w.closesAt, now)) : COPY.chip.closed}
      </button>
      <WindowSheet side={side} open={open} done={done} now={now} view={view} window={w} onClose={() => setOpen(false)} tap={tap} />
    </>
  );
}
