'use client';

import Link from 'next/link';
import { countOf } from '@askalert/core';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, Sheet } from '@askalert/ui';
import { askHref } from '../../lib/app/ask-vendor';
import { jobDate, jobPrice, jobsWith, pastJobPill } from '../../lib/app/buyer-jobs';
import { requestHref } from '../../lib/app/static-nav';
import type { AppRequest } from '../../lib/app/types';
import { useBackCloses } from '../../lib/app/use-back-closes';
import { Pill } from './job-pill';

export function PastJobsSheet({ vendor, requests, onClose }: { /** Null while it is closed. */ vendor: { id: string; name: string } | null; requests: readonly AppRequest[]; onClose: () => void }) {
  useBackCloses(vendor !== null, onClose);
  if (!vendor) return null;
  const jobs = jobsWith(requests, vendor.id);
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }} title={`Your jobs with ${vendor.name}`} className="flex h-[85%] flex-col motion-safe:animate-[window-sheet-up_.28s_ease-out]">
      <p className="-mt-3 text-sm text-muted-foreground">{countOf(jobs.length, 'request')}, newest first</p>
      {jobs.length === 0 ? <p className="my-8 text-center text-sm text-muted-foreground">No jobs with this vendor yet</p> : (
        <ul className="mt-3 divide-y divide-border/60">
          {jobs.map((job) => {
            const price = jobPrice(job);
            const pill = pastJobPill(job);
            return (
              <li key={job.id}>
                <Link href={requestHref(job.id)} className="flex min-h-16 items-center justify-between gap-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-sm font-extrabold text-foreground">{job.title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{jobDate(job)}{price ? ` · ${formatNaira(createMoney(price))}` : ''}</span>
                  </span>
                  <Pill tone={pill.tone}>{pill.label}</Pill>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {jobs.length > 0 ? <Link href={`/app/requests/?vendor=${encodeURIComponent(vendor.id)}`} className="my-2 inline-flex min-h-11 items-center self-start text-sm font-bold text-orange-text">Search and filter these</Link> : null}
      <div className="sticky -bottom-5 -mx-5 -mb-5 mt-auto border-t border-border/60 bg-card p-5">
        <Button href={askHref(vendor.id)} className="w-full">Ask again</Button>
      </div>
    </Sheet>
  );
}
