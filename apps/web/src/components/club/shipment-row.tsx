'use client';

import { countOf } from '@askalert/core';
import Link from 'next/link';
import { itemHref, type ClubBatch } from '../../lib/app/club';
import { money } from '../../lib/app/usage';
import { PANEL } from '../app/settings-parts';
import { ClubPicture } from './club-picture';
import { Countdown, SavingNote, StageChip, WishButton, unitsLine } from './parts';

/** One open shipment in the list. The row leads to its page; what the buyer asked for is under it. */
export function ShipmentRow({ batch }: { batch: ClubBatch }) {
  const { progress } = batch;
  return (
    <article className={`${PANEL} overflow-hidden`}>
      <div className="relative flex gap-3 p-3 focus-within:ring-2 focus-within:ring-inset focus-within:ring-orange-500">
        <div className="w-[84px] shrink-0 space-y-1.5">
          <ClubPicture image={batch.cover} alt="" className="size-[84px] rounded-2xl" />
          <span className="flex justify-center"><StageChip stage={batch.stage} /></span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="pr-11">
            <p className="text-xs text-muted-foreground">{batch.category}{batch.demo ? ' · demonstration' : ''}</p>
            <h3 className="text-[15px] font-extrabold leading-snug text-foreground"><Link href={itemHref(batch.id)} className="after:absolute after:inset-0 focus-visible:outline-none">{batch.name}</Link></h3>
          </div>
          <p className="mt-1"><span className="text-lg font-extrabold tabular-nums text-foreground">{money(batch.unit_total_minor)}</span> <span className="text-xs text-muted-foreground">per {batch.unit_label}</span></p>
          {batch.saving ? <SavingNote saving={batch.saving} /> : null}
          {progress ? (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border/60" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} aria-valuetext={unitsLine(progress, batch.unit_label)} aria-label="How full this shipment is">
              <div className="h-full rounded-full bg-orange-500" style={{ width: `${progress.percent}%` }} />
            </div>
          ) : null}
          <div className="mt-1.5 text-xs text-muted-foreground">
            {progress ? <p>{unitsLine(progress, batch.unit_label)}</p> : null}
            {batch.deadline ? <Countdown deadline={batch.deadline} className="text-xs font-normal text-muted-foreground" /> : null}
          </div>
        </div>
        <div className="absolute right-2 top-2 z-10"><WishButton productId={batch.product_id} wished={batch.wished} name={batch.name} /></div>
      </div>
      {batch.mine ? (
        <p className="flex min-h-11 items-center justify-between gap-3 border-t border-warning/50 bg-warning/15 pl-4 pr-2 text-sm font-semibold text-foreground">
          You asked for {countOf(batch.mine.units, batch.unit_label)}
          <Link href={itemHref(batch.id)} aria-label={`Change what you asked for: ${batch.name}`} className="inline-flex min-h-11 items-center rounded-lg px-2 font-bold text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Change</Link>
        </p>
      ) : null}
    </article>
  );
}
