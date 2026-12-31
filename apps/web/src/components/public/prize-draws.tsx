'use client';

/** Results and terms of the Prize Draw, for anyone. Everything needed to work a result out again is on the page. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button, Logo } from '@askalert/ui';
import { money } from '../../lib/app/usage';
import { CheckSteps } from './prize-check-steps';
import { PLACE, checkDraw, drawPage, lagosTime, loadDraws, type PublicDraw } from '../../lib/plug/prize';

const box = 'space-y-3 rounded-3xl border border-border bg-card p-5';
const Line = ({ name, value }: { name: string; value: string | number | null }) => (
  <div>
    <dt className="text-xs font-bold text-muted-foreground">{name}</dt>
    <dd className="break-all text-sm text-foreground">{value ?? 'Not yet'}</dd>
  </div>
);

/** Does the sums on the reader's own phone. The public number itself is checked at drand, on the reader's own tap. */
function CheckHere({ draw }: { draw: PublicDraw }) {
  const [results, setResults] = useState<Awaited<ReturnType<typeof checkDraw>> | 'failed' | null>(null);
  if (!draw.draw || !draw.tickets?.length) return null;
  return (
    <div className="space-y-2">
      <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={() => void checkDraw(draw).then(setResults, () => setResults('failed'))}>Check it on this phone</Button>
      <div role="status" className="text-sm text-foreground">
        {results === 'failed' ? <p>This browser cannot do the sums. The steps below still work.</p> : null}
        {Array.isArray(results) ? <ul className="space-y-1">{results.map((r) => <li key={r.say} className="font-semibold">{r.ok ? '✓ ' : '✗ '}{r.say}: {r.ok ? 'yes' : 'no'}</li>)}</ul> : null}
        {Array.isArray(results) && draw.draw.drand_value ? <p className="mt-1 text-muted-foreground">Last step, by you: compare the public number with api.drand.sh, round {draw.drand_round}.</p> : null}
      </div>
    </div>
  );
}

export function DrawBody({ draw: d }: { draw: PublicDraw }) {
  return (
    <article className="space-y-4">
      <section className={box}>
        <h1 className="text-2xl font-extrabold text-foreground">{d.title}</h1>
        <p className="text-sm text-muted-foreground">Worth {money(d.value_kobo)}. Ends {lagosTime(d.ends_at)}, Lagos time.</p>
        {d.status === 'CANCELLED' ? <p className="text-sm font-bold text-foreground">This draw was cancelled: {d.cancel_reason}</p> : null}
        {d.draw ? (
          <p role="status" className="text-lg font-extrabold text-foreground">{d.draw.winning_ticket === null ? 'There were no tickets, so there is no winner. The prize goes to the next draw.' : `Ticket ${d.draw.winning_ticket} was drawn`}</p>
        ) : d.status === 'CANCELLED' ? null : <p className="text-sm text-foreground">Not drawn yet.</p>}
        {d.winners?.length ? <ul className="space-y-1 text-sm text-foreground">{d.winners.map((w) => <li key={w.ticket}>Ticket {w.ticket}{w.name ? ` (${w.name})` : ''}: {PLACE[w.status]}</li>)}</ul> : null}
      </section>
      <section className={box}>
        <h2 className="text-lg font-extrabold text-foreground">Check the result yourself</h2>
        {d.draw?.reduced ? <p className="rounded-2xl border border-warning/40 bg-warning/15 p-3 text-sm font-bold text-foreground">Reduced verifiability: the public number could not be had, so this draw used the seed and the ticket list only.</p> : null}
        <dl className="space-y-3">
          <Line name="Campaign" value={d.id} />
          <Line name="Seed hash, published before the first ticket" value={d.seed_commitment} />
          <Line name="Number of tickets" value={d.entries_count} />
          <Line name="Tickets hash, published when tickets closed" value={d.entries_hash} />
          <Line name="Public random number: drand quicknet round" value={d.drand_round} />
          <Line name="Public random number: value" value={d.draw ? d.draw.drand_value ?? 'Not used' : null} />
          <Line name="Seed, shown after the draw" value={d.draw?.seed ?? null} />
          <Line name="Winning ticket" value={d.draw ? d.draw.winning_ticket ?? 'None' : null} />
        </dl>
        <CheckHere draw={d} />
        <details className="text-sm text-foreground">
          <summary className="flex min-h-11 cursor-pointer items-center font-bold">How to work it out</summary>
          <CheckSteps />
        </details>
        {d.tickets?.length ? <details className="text-sm text-foreground"><summary className="flex min-h-11 cursor-pointer items-center font-bold">All ticket numbers</summary><p className="break-words">{d.tickets.join(',')}</p></details> : null}
      </section>
      {d.terms ? (
        <section className={box}>
          <h2 className="text-lg font-extrabold text-foreground">Terms, version {d.terms_version}</h2>
          {d.terms_draft ? <p className="font-extrabold text-foreground">DRAFT FOR LAWYER</p> : null}
          <p className="whitespace-pre-line break-words text-sm text-foreground">{d.terms}</p>
        </section>
      ) : null}
    </article>
  );
}

export function PrizeDraws() {
  const id = useSearchParams().get('id');
  const [draws, setDraws] = useState<PublicDraw[] | null | 'loading'>('loading');
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    setDraws('loading');
    void loadDraws(id).then((next) => live && setDraws(next));
    return () => {
      live = false;
    };
  }, [id, turn]);
  return (
    <main className="mx-auto min-h-screen max-w-2xl space-y-5 bg-background p-5 text-foreground">
      <Link href="/" aria-label="AskAlert home" className="inline-flex min-h-11 items-center"><Logo className="h-9 w-auto" /></Link>
      {draws === 'loading' ? <p role="status" className="text-sm text-muted-foreground">Loading</p> : null}
      {draws === null ? <div role="status" className={box}><p className="text-sm">We could not load this page.</p><Button type="button" className="min-h-11" onClick={() => setTurn(turn + 1)}>Try again</Button></div> : null}
      {Array.isArray(draws) && draws.length === 0 ? <p role="status" className="text-sm text-muted-foreground">There is no draw to show.</p> : null}
      {Array.isArray(draws) && id && draws[0] ? <DrawBody draw={draws[0]} /> : null}
      {Array.isArray(draws) && !id && draws.length ? (
        <>
          <h1 className="text-2xl font-extrabold">Prize Draw results</h1>
          <ul className="space-y-3">{draws.map((d) => (
            <li key={d.id}><Link href={drawPage(d.id)} className="block min-h-11 rounded-3xl border border-border bg-card p-4"><span className="block font-extrabold">{d.title}</span><span className="text-sm text-muted-foreground">{d.draw?.winning_ticket ? `Ticket ${d.draw.winning_ticket} was drawn` : d.status === 'CANCELLED' ? 'Cancelled' : `Ends ${lagosTime(d.ends_at)}`}</span></Link></li>
          ))}</ul>
        </>
      ) : null}
    </main>
  );
}
