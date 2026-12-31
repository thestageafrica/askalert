'use client';

/** The Prize Draw page. It shows what the server says and changes nothing about tickets, the draw or the winner. */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button, Sheet, Skeleton, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { Check, ClaimSheet, WinCard } from './prize-claim';
import { PrizeHero } from './prize-hero';
import { CheckSteps } from '../public/prize-check-steps';
import { claimTickets, drawPage, earnRule, enterFree, lagosTime, loadPrizePage, milestone, nextLine, phaseOf, ticketLine, type FullPrize, type PrizePage } from '../../lib/plug/prize';
import { longDay } from '../../lib/plug/summary';
import { plugHome } from '../../lib/plug/track';
import type { SignUpSide } from '../../lib/plug/referral-code';

const card = 'rounded-[1.5rem] border border-border/60 bg-card p-5';
const quiet = 'inline-flex min-h-11 items-center text-sm font-bold text-orange-text underline underline-offset-2';
const FEW = 6;

function Chips({ tickets }: { tickets: FullPrize['tickets'] }) {
  const [all, setAll] = useState(false);
  const shown = all ? tickets : tickets.slice(0, FEW);
  return (
    <>
      <ul aria-label="Your ticket numbers" className="mt-2 flex flex-wrap gap-2">
        {shown.map((ticket) => (
          <li key={ticket.n} className={cn('rounded-lg border border-dashed border-orange-500 bg-orange-500/10 px-3 py-1.5 font-mono text-sm font-bold text-orange-text', ticket.new && 'border-solid')}>
            No. {ticket.n}{ticket.new ? ' · new' : ''}
          </li>
        ))}
      </ul>
      {tickets.length > FEW ? <button type="button" aria-expanded={all} className={quiet} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${tickets.length}`}</button> : null}
    </>
  );
}

const Row = ({ title, rule, href }: { title: string; rule: string; href?: string }) => {
  const inside = (
    <>
      <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-foreground">{title}</span><span className="block text-xs text-muted-foreground">{rule}</span></span>
      {href ? <span aria-hidden className="text-lg text-muted-foreground">›</span> : null}
    </>
  );
  const box = 'flex min-h-14 items-center gap-3 rounded-2xl border border-border/60 px-4 py-2';
  return href ? <Link href={href} className={box}>{inside}</Link> : <div className={box}>{inside}</div>;
};

function Tickets({ page, mode, busy, problem, onClaim, onFree }: { page: PrizePage; mode: SignUpSide; busy: boolean; problem: string | null; onClaim: () => void; onFree: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const { prize, upcoming } = page;
  if (!prize) {
    return upcoming ? <section className={card}><h2 className="text-base font-extrabold text-foreground">Your tickets</h2><p className="mt-1 text-sm text-muted-foreground">No tickets yet. The draw opens on {lagosTime(upcoming.starts_at)}, Lagos time.</p></section> : null;
  }
  const n = prize.tickets.length;
  const phase = phaseOf(prize);
  const first = prize.can_enter && prize.ready && !prize.agreed;
  const free = prize.can_enter && prize.free_entry;
  const full = prize.open && n >= prize.cap;
  return (
    <section aria-labelledby="prize-tickets" className={card}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="prize-tickets" className="text-base font-extrabold text-foreground">Your tickets</h2>
        <span className="text-2xl font-extrabold tabular-nums text-foreground">{n}</span>
      </div>
      {prize.under_review && phase !== 'Drawn' ? <p className="mt-2 rounded-xl bg-card-muted p-3 text-sm text-foreground">Your tickets are under review. We are checking a few details on your account. You keep your tickets, and they count again when the review ends.</p> : null}
      {n ? <Chips tickets={prize.tickets} /> : <p className="mt-1 text-sm text-muted-foreground">{phase === 'Open' ? 'No tickets yet.' : 'You had no tickets in this draw.'}</p>}
      {phase === 'Closed' ? <p className="mt-3 text-sm text-muted-foreground">Tickets are locked. The result shows here after the draw.</p> : null}
      {phase === 'Drawn' && n && !prize.winner ? <p className="mt-3 text-sm text-foreground">{ticketLine(n, 'had')}. Better luck next time.</p> : null}
      {phase === 'Open' && !prize.can_enter ? <p className="mt-3 text-sm text-muted-foreground">You cannot take part in this draw. You need a checked WhatsApp number, and AskAlert staff cannot take part.</p> : null}
      {full ? <p className="mt-3 text-sm text-muted-foreground">You have the most tickets one person can have in this draw.</p> : null}
      {phase === 'Open' && prize.can_enter && !full ? (
        <div className="mt-4 space-y-2">
          <h3 className="text-sm font-bold text-foreground">{n ? 'Earn another ticket' : 'Earn a ticket'}</h3>
          <Row title="Bring friends who use AskAlert" rule={earnRule(prize)} href={plugHome(mode)} />
          {free ? <Row title="Use your free entry" rule="1 ticket, once in this draw" /> : null}
          {nextLine(prize.more) && !first ? <p className="text-xs text-muted-foreground">{nextLine(prize.more)}</p> : null}
          {first || free ? <Check on={agreed} set={setAgreed}>I am 18 or older and have read the <Link href={drawPage(prize.id)} className="font-bold underline">rules</Link></Check> : null}
          {first ? <Button className="min-h-12 w-full" disabled={!agreed || busy} onClick={onClaim}>Get my ticket</Button> : <Button className="min-h-12 w-full" href={plugHome(mode)}>Invite friends</Button>}
          {free ? <Button variant="secondary" className="min-h-11 w-full" disabled={!agreed || busy} onClick={onFree}>Use my free entry</Button> : null}
        </div>
      ) : null}
      {problem ? <p role="alert" className="mt-2 text-sm font-semibold text-notice-danger-text">{problem}</p> : null}
    </section>
  );
}

function Fair({ prize }: { prize: FullPrize | null }) {
  const [open, setOpen] = useState(false);
  const drawn = prize !== null && phaseOf(prize) === 'Drawn';
  return (
    <section aria-labelledby="prize-fair" className={card}>
      <h2 id="prize-fair" className="flex items-center gap-3 text-base font-extrabold text-foreground">
        <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-success/15 text-success"><svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Z" /><path d="m9 12 2 2 4-4" /></svg></span>
        How we keep it fair
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">Staff cannot change a ticket, the public number or the winner. The ticket is worked out from numbers we publish, and anyone can check it.</p>
      {prize ? (
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{prize.open ? 'Tickets lock' : 'Tickets locked'}</dt><dd className="text-right font-semibold text-foreground">{lagosTime(prize.closes_at)}</dd></div>
          <div className="flex justify-between gap-4"><dt className="shrink-0 text-muted-foreground">Public number</dt><dd className="min-w-0 break-all text-right font-semibold text-foreground">{drawn ? prize.drand_value ?? 'Not used' : 'Revealed at the draw'}</dd></div>
        </dl>
      ) : null}
      <button type="button" aria-haspopup="dialog" className={cn(quiet, 'mt-1')} onClick={() => setOpen(true)}>See how to check a draw</button>
      <Sheet open={open} onOpenChange={setOpen} title="How to check a draw">
        <div className="space-y-4">
          <CheckSteps />
          <Button href={drawPage(prize?.id)} variant="secondary" className="min-h-11 w-full">{drawn ? 'Check this draw' : 'Open the results page'}</Button>
        </div>
      </Sheet>
    </section>
  );
}

function Past({ past }: { past: PrizePage['past'] }) {
  if (!past.length) return null;
  return (
    <section aria-labelledby="prize-past" className={card}>
      <h2 id="prize-past" className="text-base font-extrabold text-foreground">Past draws</h2>
      <ul className="mt-1 divide-y divide-border/60">
        {past.map((draw, i) => (
          <li key={draw.id} className="flex items-center gap-3 py-2">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-orange-500/15 text-sm font-extrabold text-orange-text">{draw.name ? draw.name.slice(0, 1).toUpperCase() : `W${i + 1}`}</span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-bold text-foreground">{draw.name ?? `Winner ${i + 1}`}: {draw.title}</p>
              <p className="text-xs text-muted-foreground">{draw.ticket ? `Ticket ${draw.ticket} · ` : ''}{longDay(draw.drawn_at)}</p>
            </div>
            <Link href={drawPage(draw.id)} aria-label={`Check the draw for ${draw.title}`} className={cn(quiet, 'shrink-0 px-2')}>Check</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PrizePageBody({ page, mode, now, still, busy = false, problem = null, onClaim, onFree, onReload }: {
  page: PrizePage; mode: SignUpSide; now: number; still: boolean; busy?: boolean; problem?: string | null; onClaim: () => void; onFree: () => void; onReload: () => void;
}) {
  const [claiming, setClaiming] = useState(false);
  const { prize } = page;
  const winner = prize?.winner ?? null;
  return (
    <>
      {prize && winner ? <WinCard prize={prize} winner={winner} now={now} onClaim={() => setClaiming(true)} /> : null}
      <PrizeHero page={page} now={now} still={still} />
      <Tickets page={page} mode={mode} busy={busy} problem={problem} onClaim={onClaim} onFree={onFree} />
      <Fair prize={prize} />
      <Past past={page.past} />
      <footer className="flex flex-wrap items-center justify-center gap-x-4 text-xs text-muted-foreground">
        <Link href={drawPage(prize?.id)} className="inline-flex min-h-11 items-center font-bold underline underline-offset-2">Rules</Link>
        <Link href="/terms/" className="inline-flex min-h-11 items-center font-bold underline underline-offset-2">Terms</Link>
      </footer>
      {prize && winner ? <ClaimSheet prize={prize} winner={winner} open={claiming} onClose={(sent) => { setClaiming(false); if (sent) onReload(); }} /> : null}
    </>
  );
}

/** The server's clock, moved on by this phone. Once a second, or once a minute for people who asked for less movement. */
function useClock(serverNow: string | null): { now: number; still: boolean } {
  const [still] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!serverNow) return;
    const ahead = Date.parse(serverNow) - Date.now();
    const tick = () => setNow(Date.now() + ahead);
    tick();
    const timer = window.setInterval(tick, still ? 60_000 : 1000);
    return () => window.clearInterval(timer);
  }, [serverNow, still]);
  return { now: now || (serverNow ? Date.parse(serverNow) : 0), still };
}

export function PrizeDrawView({ mode }: { mode: SignUpSide }) {
  const [state, setState] = useState<{ kind: 'loading' | 'off' | 'error' } | { kind: 'ready'; page: PrizePage }>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const page = state.kind === 'ready' ? state.page : null;
  const { now, still } = useClock(page?.now ?? null);
  const load = useCallback(async () => {
    const next = await loadPrizePage(mode);
    setState(!next ? { kind: 'error' } : next.on ? { kind: 'ready', page: next } : { kind: 'off' });
  }, [mode]);
  useEffect(() => {
    void load();
  }, [load]);

  // When the moment on the clock has come, the page is read again, once for each moment.
  const at = page ? milestone(page, Date.parse(page.now))?.at ?? null : null;
  const passed = at !== null && now > 0 && Date.parse(at) <= now;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!passed || asked.current === at) return;
    asked.current = at;
    void load();
  }, [passed, at, load]);

  const act = async (doing: Promise<string | null>) => {
    setBusy(true);
    const wrong = await doing;
    setProblem(wrong);
    if (!wrong) await load();
    setBusy(false);
  };
  const prize = page?.prize ?? null;
  if (state.kind === 'loading' || page) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 pb-8 pt-4">
        {page ? <PrizePageBody page={page} mode={mode} now={now} still={still} busy={busy} problem={problem} onReload={() => void load()}
          onClaim={() => prize && void act(claimTickets(prize))} onFree={() => prize && void act(enterFree(prize))} />
          : <div role="status" aria-label="Loading the Prize Draw" className="space-y-4"><Skeleton className="h-64 w-full" /><Skeleton className="h-48 w-full" /><Skeleton className="h-40 w-full" /></div>}
      </div>
    );
  }
  return (
    <div>
      <AppHeader title="Prize Draw" />
      <div className="mx-auto max-w-2xl space-y-4 pb-8 pt-2">
        {state.kind === 'off' ? <p role="status" className={cn(card, 'text-sm text-muted-foreground')}>The Prize Draw is not open right now.</p> : (
          <div role="status" className={cn(card, 'space-y-3')}>
            <p className="text-sm text-foreground">We could not load the Prize Draw. Check your connection.</p>
            <Button className="min-h-11" onClick={() => { setState({ kind: 'loading' }); void load(); }}>Try again</Button>
          </div>
        )}
      </div>
    </div>
  );
}
