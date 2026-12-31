'use client';

/** Running a draw and giving the prize. Nothing here can choose or change a ticket. */
import { countOf } from '@askalert/core';
import { RecordPeople } from './record-code';
import { useRef, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import type { AdminRole } from '../lib/roles';
import { IMAGE_TYPES, uploadClubImage } from '../lib/club-media';
import { can } from '../lib/permissions';
import { DETAIL, STEPS, WINNER_STATUS, openDetails, stepName, type PrizeCampaign, type PrizeDraw, type PrizeWinner } from '../lib/prize-admin';
import { adminBrowserClient } from '../lib/supabase-browser';
import { Notice, Panel } from './admin-ui';
import type { Ask } from './prize-admin-view';
import type { PrizeCall } from './prize-campaign-editor';

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });
const PROOF: Record<string, string> = { clean: 'Photo scanned and safe.', scanning: 'The photo is being scanned. Reload in a minute.', not_scanned: 'The photo was not scanned: the scanner is off. Send it again when it is on.', review: 'The photo waits for staff.' };

/** Whether this role may give this kind of prize. The server checks it again. */
export const mayGive = (role: AdminRole, type: PrizeCampaign['prize_type']) => can(role, 'admin_prize_fulfil') && (role === 'super_admin' || (type === 'CASH' ? role === 'finance' : role === 'operations'));

function Give({ campaign: c, winner: w, mayOpen, call, reload }: { campaign: PrizeCampaign; winner: PrizeWinner; mayOpen: boolean; call: PrizeCall; reload: () => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState<Record<string, string> | null>(null);
  const [bankRef, setBankRef] = useState('');
  const [tax, setTax] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const open = async () => {
    const client = adminBrowserClient();
    if (!client) return;
    const reply = await openDetails(client, w.id, reason.trim());
    setProblem(reply.problem);
    setDetails(reply.details);
  };
  const send = async (file: File) => {
    setPercent(0);
    const wrong = await uploadClubImage('prize_proof', w.id, file, setPercent);
    setPercent(null);
    setProblem(wrong);
    await reload();
  };
  const paid = c.prize_type === 'CASH';
  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      {w.has_details && !mayOpen ? <p>Only a super admin can open the winner’s details. Ask one to give you what you need.</p> : null}
      {w.has_details && mayOpen ? (
        details ? (
          <>
            <dl className="grid gap-1 sm:grid-cols-2">{Object.entries(details).filter(([, value]) => value).map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{DETAIL[key] ?? key}</dt><dd className="break-words font-semibold">{value}</dd></div>)}</dl>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setDetails(null)}>Hide</Button>
          </>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <Input label="Why do you need the details?" hint="At least 5 characters. Opening them is recorded, and needs a code entered in the last 10 minutes." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            <Button type="button" variant="secondary" className="min-h-11" disabled={reason.trim().length < 5} onClick={() => void open()}>Open the details</Button>
          </div>
        )
      ) : null}
      {c.prize_type === 'PHYSICAL' ? (
        <div className="space-y-1">
          <input ref={picker} type="file" accept={IMAGE_TYPES} className="hidden" aria-label="Photo of the handover" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void send(file); }} />
          <Button type="button" variant="secondary" className="min-h-11" disabled={percent !== null} onClick={() => picker.current?.click()}>{percent === null ? 'Send a photo of the handover' : `Sending ${percent}%`}</Button>
          <p className="text-xs text-muted-foreground">{w.proof ? PROOF[w.proof] ?? 'Waiting' : 'Needed before “Handed over”.'}</p>
        </div>
      ) : null}
      {paid ? (
        <>
          <Notice>Pay by hand from the bank, once, after you have checked the account name. This records it. It does not send money.</Notice>
          <Input label="Bank reference" value={bankRef} maxLength={100} onChange={(e) => setBankRef(e.target.value)} />
        </>
      ) : null}
      <Input label={paid ? 'Tax note for the accountant' : 'Note'} value={tax} maxLength={500} onChange={(e) => setTax(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        {STEPS[c.prize_type].filter(([step]) => !w.steps.some((done) => done.step === step)).map(([step, label]) => (
          <Button key={step} type="button" className="min-h-11" disabled={(step === 'HANDED_OVER' && w.proof !== 'clean') || (step === 'PAID' && bankRef.trim().length < 4)}
            onClick={() => void call('admin_prize_fulfil', { p_winner: w.id, p_step: step, p_payment_ref: paid ? bankRef.trim() : null, p_tax_note: tax.trim() || null }, 'Recorded.')}>{label}</Button>
        ))}
      </div>
      {problem ? <Notice tone="warning">{problem}</Notice> : null}
    </div>
  );
}

export function PrizeDrawDesk({ campaign: c, draw: d, role, call, reload, onAsk }: { campaign: PrizeCampaign; draw?: PrizeDraw; role: AdminRole; call: PrizeCall; reload: () => Promise<void>; onAsk: (ask: Ask) => void }) {
  if (!d && c.status !== 'CLOSED') return null;
  const boss = can(role, 'admin_prize_ask_draw');
  const ask = (more: Partial<Ask> & Pick<Ask, 'title' | 'text' | 'fn' | 'label' | 'done'>) => onAsk({ args: { p_campaign: c.id }, danger: false, ...more });
  return (
    <Panel title={`The draw: ${c.title}`}>
      <div className="space-y-3 text-sm">
        {!d ? (
          <>
            <p>Tickets are closed. Two super admins must agree before it runs.</p>
            {boss ? <Button type="button" className="min-h-11" onClick={() => ask({ title: 'Run this draw?', text: 'Another super admin must confirm. The computer picks the ticket; nobody can choose it.', fn: 'admin_prize_ask_draw', label: 'Ask for the draw', done: 'Asked. Another super admin must confirm.', noReason: true })}>Run draw</Button> : null}
          </>
        ) : null}
        {d?.status === 'ASKED' ? (
          <>
            <p>Asked for {when(d.asked_at)}. {d.mine ? 'Another super admin must confirm.' : 'Waiting for a second super admin.'}</p>
            {boss && !d.mine ? <Button type="button" className="min-h-11" onClick={() => ask({ title: 'Confirm this draw?', text: 'It runs once, by itself, as soon as the public number is out. It cannot be run again.', fn: 'admin_prize_confirm_draw', label: 'Confirm the draw', done: 'Confirmed.', noReason: true })}>Confirm the draw</Button> : null}
          </>
        ) : null}
        {d?.status === 'APPROVED' ? (
          <>
            <p>Confirmed. Waiting for the public number (round {c.drand_round}). {d.tries ? `Tried ${countOf(d.tries, 'time')}.` : ''}</p>
            {boss && d.can_reduce ? <Button type="button" variant="secondary" className="min-h-11" onClick={() => ask({ title: 'Draw without the public number?', text: 'The result will use the seed and the ticket list only. The results page will say “Reduced verifiability” for good.', fn: 'admin_prize_draw_without', label: 'Draw without it', done: 'Drawn.', danger: true })}>Draw without the public number</Button> : null}
          </>
        ) : null}
        {d?.status === 'NO_ENTRIES' ? <p>There were no tickets, so there is no winner. Use the prize in a new draw.</p> : null}
        {d?.status === 'DRAWN' ? <p className="font-bold">Ticket {d.winning_ticket} of {d.entries_count} was drawn.{d.reduced ? ' Reduced verifiability.' : ''}</p> : null}
        {d?.winners.length ? (
          <ul className="space-y-3">{d.winners.map((w) => (
            <li key={w.id} className="space-y-2">
              <p>Ticket {w.ticket} <RecordPeople id={w.user_id} />: {WINNER_STATUS[w.status]}.{w.status === 'NOTIFIED' ? ` Until ${when(w.claim_by)}.` : ''}{w.status === 'FORFEITED' && w.reason ? ` ${w.reason}` : ''}</p>
              {w.steps.length ? <ol className="text-muted-foreground">{w.steps.map((step) => <li key={`${step.step}${step.at}`}>{stepName(step.step)}, {when(step.at)}{step.payment_ref ? `, reference ${step.payment_ref}` : ''}{step.tax_note ? `. ${step.tax_note}` : ''}</li>)}</ol> : null}
              {w.status === 'VERIFIED' && mayGive(role, c.prize_type) ? <Give campaign={c} winner={w} mayOpen={can(role, 'admin_prize_details')} call={call} reload={reload} /> : null}
              {boss && ['NOTIFIED', 'VERIFIED'].includes(w.status) ? <Button type="button" variant="ghost" className="min-h-11" onClick={() => ask({ title: 'Pass the prize on?', text: `Ticket ${w.ticket} loses the prize. It goes to the next ticket by the published rule. This cannot be undone.`, fn: 'admin_prize_forfeit', args: { p_winner: w.id }, label: 'Pass it on', done: 'Passed on.', danger: true })}>Pass the prize on</Button> : null}
            </li>
          ))}</ul>
        ) : null}
      </div>
    </Panel>
  );
}
