'use client';

import { useEffect, useState } from 'react';
import { clubImageUrl } from '../../lib/app/club-media';
import { naira } from '../../lib/plug/summary';
import { lagosTime, milestone, phaseOf, spokenTime, timeLeft, type PrizeCard, type PrizePage } from '../../lib/plug/prize';

function Picture({ image }: { image: PrizeCard['image'] }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (image) void clubImageUrl(image.path).then((found) => live && setUrl(found));
    return () => {
      live = false;
    };
  }, [image]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={image?.alt ?? ''} className="mt-3 aspect-video w-full rounded-2xl object-cover" /> : null;
}

/** `still` is for people who asked for less movement: no seconds, and the caller moves it once a minute. */
export function Countdown({ say, at, now, still }: { say: string; at: string; now: number; still: boolean }) {
  const left = timeLeft(at, now);
  const boxes: [number, string][] = [[left.days, 'days'], [left.hours, 'hours'], [left.min, 'min'], ...(still ? [] : [[left.sec, 'sec'] as [number, string]])];
  return (
    <div role="timer" aria-label={`${say} ${spokenTime(left)}`} className="mt-4">
      <p aria-hidden className="text-sm text-surface/80">{say}</p>
      <div aria-hidden className="mt-1.5 flex gap-2">
        {boxes.map(([value, name]) => (
          <div key={name} className="flex-1 rounded-xl bg-surface/10 py-2 text-center">
            <p className="text-xl font-extrabold tabular-nums">{String(value).padStart(2, '0')}</p>
            <p className="text-xs text-surface/80">{name}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Navy in light and dark mode, so the words on it are always the light ones. */
export function PrizeHero({ page, now, still }: { page: PrizePage; now: number; still: boolean }) {
  const { prize, upcoming } = page;
  const shown = prize ?? upcoming;
  const phase = prize ? phaseOf(prize) : 'Upcoming';
  const next = milestone(page, now);
  return (
    <section aria-labelledby="prize-page" className="aa-light rounded-[1.75rem] border border-surface/15 bg-navy-950 p-5 text-surface">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h1 id="prize-page" className="text-xs font-bold uppercase tracking-widest text-orange-400">Prize Draw</h1>
        {shown ? <span className="rounded-full bg-surface/15 px-3 py-1 text-xs font-semibold">{phase}</span> : null}
      </div>
      {shown ? (
        <>
          <p className="mt-3 text-sm text-surface/80">The prize</p>
          <p className="break-words text-2xl font-extrabold">{shown.title}</p>
          <p className="text-sm text-surface/80">Worth {naira(shown.value_kobo)}</p>
          {prize?.description ? <p className="mt-1 break-words text-sm text-surface/80">{prize.description}</p> : null}
          <Picture image={prize?.image ?? null} />
          {next ? <Countdown {...next} now={now} still={still} /> : null}
          <p className="mt-3 text-sm text-surface/80">
            {phase === 'Drawn' ? (prize?.winning_ticket ? `Ticket ${prize.winning_ticket} was drawn` : 'The draw is done')
              : next || phase === 'Upcoming' ? `The draw is after ${lagosTime(shown.ends_at)}, Lagos time` : 'The draw is about to run. The result shows here.'}
          </p>
        </>
      ) : <p className="mt-3 text-lg font-extrabold">There is no draw right now</p>}
    </section>
  );
}
