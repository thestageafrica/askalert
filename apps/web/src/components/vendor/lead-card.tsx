import { createMoney, formatNaira } from '@askalert/payments/browser';
import { Button, cn } from '@askalert/ui';
import { LEAD_STEPS, leadNote, leadStep } from '../../lib/app/list-cards';
import type { VendorLead } from '../../lib/vendor/types';
import { deskFilterForLead, leadPill } from '../../lib/vendor/vendor-desk';
import { Pill } from '../app/job-pill';
import { ProgressSteps } from '../app/list-card';

/** One lead in the list. The card opens it; a new lead also has its two answers on the card. */
export function LeadCard({ lead, now, selected, onOpen }: { lead: VendorLead; now: number; selected: boolean; onOpen: (start?: 'quote' | 'decline') => void }) {
  const tab = deskFilterForLead(lead);
  const over = tab === 'expired' || tab === 'declined';
  const pill = leadPill(lead, now);
  const step = leadStep(lead.status, lead.closed);
  const note = leadNote(lead);
  const facts = [
    lead.area ?? 'Area not given',
    lead.activeQuote ? `Your quote ${formatNaira(createMoney(lead.activeQuote.amountMinor))}` : null,
    lead.matchedByTeam ? 'Matched by the AskAlert team' : null,
  ].filter(Boolean);
  return (
    <article className={cn('rounded-[1.4rem] border bg-card shadow-sm', selected ? 'border-orange-500 ring-1 ring-orange-500' : 'border-border/60', over && 'border-dashed bg-card-muted/60')}>
      <button type="button" aria-current={selected ? 'true' : undefined} onClick={() => onOpen()} className="block w-full space-y-2.5 rounded-[1.4rem] p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <span className="flex items-start justify-between gap-3">
          <span className={cn('min-w-0 pt-1 text-[11px] font-bold uppercase tracking-wide', over ? 'text-muted-foreground' : 'text-orange-text')}>{lead.categoryName}</span>
          <Pill tone={pill.tone}>{pill.label}</Pill>
        </span>
        <span className={cn('line-clamp-2 break-words text-base font-extrabold leading-snug', over ? 'text-muted-foreground' : 'text-foreground')}>{lead.title}</span>
        <span className="block text-sm text-muted-foreground">{facts.join(' · ')}</span>
        {step === null ? null : <ProgressSteps label="Lead progress" steps={LEAD_STEPS} current={step} />}
        {tab === 'open' ? null : <span className={cn('block text-sm', note.actionNeeded ? 'font-bold text-foreground' : 'text-muted-foreground')}>{note.text}</span>}
      </button>
      {tab === 'open' ? (
        <div className="flex gap-2 px-4 pb-4">
          <Button type="button" className="min-h-11 flex-1" onClick={() => onOpen('quote')}>Send quote</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => onOpen('decline')}>Decline</Button>
        </div>
      ) : null}
    </article>
  );
}
