'use client';

import { useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { useAdminStore } from '../../lib/admin-store';
import { can } from '../../lib/permissions';
import { HARD_NAMES, SOFT_NAMES, WHY_NAMES, candidatesSchema, matchProblem, mayPick, sentSchema, type Candidate } from '../../lib/match';
import { adminRpc } from '../../lib/admin-rpc';
import { supplyProblem } from '../../lib/supply';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatWhen } from '../../lib/request-admin';
import { Notice, Panel, StatusBadge } from '../admin-ui';
import { Loaded, ReasonBox, Tick, day, usePlaces, useSupplyRead } from '../supply/parts';

const KEPT = { open: 'Waiting for them to be approved', sent: 'Sent', expired: 'Ended', cancelled: 'Cancelled' } as const;

async function call(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { data: null, error: 'Sign in required.' };
  const { data, error } = await adminRpc(client, fn, args);
  return { data, error: error ? (matchProblem(error.message) ?? supplyProblem(error.message)) : null };
}

/** Pick vendors for a request nobody answered. Shows why the automatic match left each one out. */
export function MatchPanel({ requestId, category, onDone }: { requestId: string; category: string; onDone: () => void }) {
  const { role } = useAdminStore();
  const places = usePlaces();
  const [turn, setTurn] = useState(0);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [widen, setWiden] = useState(false);
  const [related, setRelated] = useState(false);
  const [other, setOther] = useState('');
  const [box, setBox] = useState<'send' | 'keep' | null>(null);
  const [prospect, setProspect] = useState('');
  const [told, setTold] = useState<string | null>(null);
  const relatedTo = related ? other || category : null;
  const data = useSupplyRead(candidatesSchema, 'admin_match_candidates', { p_request: requestId, p_related: relatedTo }, turn);
  if (!can(role, 'admin_send_match')) return null;

  const done = (text: string) => {
    setTold(text);
    setPicked([]);
    setTurn((n) => n + 1);
    onDone();
  };
  const send = async (ids: readonly string[], reason: string) => {
    const { data: out, error } = await call('admin_send_match', { p_request: requestId, p_vendors: ids, p_reason: reason, p_widen: widen, p_related: relatedTo });
    if (error) return error;
    const parsed = sentSchema.safeParse(out);
    if (!parsed.success) return 'Could not read the answer. Reload the page.';
    const missed = parsed.data.not_sent.length;
    done(`Sent to ${parsed.data.sent} ${parsed.data.sent === 1 ? 'vendor' : 'vendors'}.${missed ? ` ${missed} could not be sent.` : ''}`);
    return null;
  };
  const keep = async (reason: string) => {
    const { error } = await call('admin_reserve_lead', { p_request: requestId, p_prospect: prospect, p_reason: reason });
    if (!error) done('Kept. They see it only after their account is approved.');
    return error;
  };

  const line = (v: Candidate, max: number, chosen: readonly string[]) => {
    const free = mayPick(v, widen, related);
    const on = chosen.includes(v.id);
    return (
      <li key={v.id}>
        <label className="flex min-h-11 items-start gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-sm">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-orange-500" checked={on} disabled={!free || (!on && chosen.length >= max)}
            onChange={() => setPicked(on ? chosen.filter((id) => id !== v.id) : [...chosen, v.id])} />
          <span className="min-w-0 space-y-1.5">
            <span className="block font-semibold text-foreground">{v.name}</span>
            <span className="flex flex-wrap gap-1.5">
              {v.hard.map((r) => <StatusBadge key={r} tone="danger">{HARD_NAMES[r] ?? r}</StatusBadge>)}
              {v.soft.map((r) => <StatusBadge key={r} tone="neutral">{SOFT_NAMES[r] ?? r}</StatusBadge>)}
              {v.hard.length + v.soft.length === 0 ? <span className="text-xs text-muted-foreground">Fits. The automatic match did not choose them.</span> : null}
            </span>
          </span>
        </label>
      </li>
    );
  };

  return (
    <Panel title="Match by hand" description="Pick vendors for this request. They get the normal lead, marked “Matched by the AskAlert team” in the app. Contact details stay private until payment.">
      <Loaded data={data}>{(d) => {
        // A vendor picked under a tick that is off again is not sent.
        const chosen = picked.filter((id) => d.vendors.some((v) => v.id === id && mayPick(v, widen, related)));
        const act = d.on && d.open;
        return (
          <div className="space-y-4">
            {told ? <Notice tone="success">{told}</Notice> : null}
            {d.on ? null : <Notice>Matching by hand is off. A super admin turns it on in Settings, Features.</Notice>}
            {d.open ? null : <Notice>This request does not wait for a price, so it cannot be matched now.</Notice>}
            {d.open && d.why ? <p className="text-sm"><span className="font-semibold">Why it waits: </span>{WHY_NAMES[d.why] ?? d.why}</p> : null}
            {d.asked_at ? <Notice tone="warning">{`The buyer asked for a match, ${formatWhen(d.asked_at)}.`}{d.note ? ` Their note: ${d.note}` : ''}</Notice> : null}
            <div className="space-y-1">
              <Tick label="Include vendors outside the area" checked={widen} onChange={setWiden} />
              <Tick label="Include a related service" checked={related} onChange={setRelated} />
              {related ? <Select label="Also look in this category" value={other} onChange={(event) => setOther(event.target.value)} options={[{ value: '', label: 'Only the same category' }, ...places.categories.filter((c) => c.value !== category)]} /> : null}
            </div>
            {d.vendors.length === 0 ? <Notice>There is no vendor to ask.</Notice> : <ul className="space-y-2">{d.vendors.map((v) => line(v, d.max, chosen))}</ul>}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" disabled={!act || chosen.length === 0} onClick={() => setBox('send')}>{chosen.length > 0 ? `Send to ${chosen.length}` : 'Send'}</Button>
              {can(role, 'admin_reserve_lead') ? <Button type="button" variant="secondary" disabled={!act} onClick={() => setBox('keep')}>Keep it for a prospect</Button> : null}
              <span className="text-xs text-muted-foreground">{`Up to ${d.max} at one time.`}</span>
            </div>
            {d.reservations.length > 0 ? (
              <ul className="space-y-1 text-sm">
                {d.reservations.map((r) => <li key={r.id}>{`${r.prospect}: ${KEPT[r.status]}${r.status === 'open' ? `, until ${day(r.expires_at)}` : ''}`}</li>)}
              </ul>
            ) : null}
            {box === 'send' ? <ReasonBox title={`Send to ${chosen.length} ${chosen.length === 1 ? 'vendor' : 'vendors'}?`} text="The reason is kept in the audit log. Quiet hours still apply to alerts." label="Send" onClose={() => setBox(null)} onSend={(reason) => send(chosen, reason)} /> : null}
            {box === 'keep' ? (
              <ReasonBox title="Keep this request for a prospect?" text="They see nothing until their account is approved. It ends by itself, or when the buyer books someone else." label="Keep it" onClose={() => setBox(null)} onSend={keep}>
                <Input label="Prospect reference" value={prospect} maxLength={40} onChange={(event) => setProspect(event.target.value)} />
              </ReasonBox>
            ) : null}
          </div>
        );
      }}</Loaded>
    </Panel>
  );
}
