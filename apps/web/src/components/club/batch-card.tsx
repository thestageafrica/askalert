'use client';

import Link from 'next/link';
import type { ClubBatch } from '../../lib/app/club';
import { itemHref } from '../../lib/app/club';
import { money } from '../../lib/app/usage';
import { ClubPicture } from './club-picture';
import { Countdown, ProgressBar, SavingNote, StageChip, WishButton } from './parts';

/** One open shipment in the list. The whole card leads to its page. */
export function BatchCard({ batch }: { batch: ClubBatch }) {
  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm transition motion-safe:hover:-translate-y-0.5 hover:shadow-lg focus-within:ring-2 focus-within:ring-orange-500">
      <div className="relative">
        <ClubPicture image={batch.cover} alt="" className="aspect-[4/3] w-full" />
        <span className="absolute left-3 top-3"><StageChip stage={batch.stage} /></span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <p className="text-xs font-semibold text-muted-foreground">{batch.category}{batch.demo ? ' · demonstration' : ''}</p>
        <h3 className="text-base font-extrabold text-foreground">
          <Link href={itemHref(batch.id)} className="after:absolute after:inset-0 focus-visible:outline-none">{batch.name}</Link>
        </h3>
        <p><span className="text-xl font-extrabold tabular-nums text-foreground">{money(batch.unit_total_minor)}</span> <span className="text-sm text-muted-foreground">per {batch.unit_label}</span></p>
        {batch.saving ? <SavingNote saving={batch.saving} /> : null}
        <div className="mt-auto space-y-2 pt-2">
          {batch.progress ? <ProgressBar progress={batch.progress} unit={batch.unit_label} /> : null}
          {batch.deadline ? <Countdown deadline={batch.deadline} className="text-xs" /> : null}
          {batch.mine ? <p className="text-xs font-bold text-orange-text">You asked for {batch.mine.units}</p> : null}
        </div>
      </div>
      <div className="absolute right-3 top-3 z-10"><WishButton productId={batch.product_id} wished={batch.wished} name={batch.name} /></div>
    </article>
  );
}
