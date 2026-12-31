'use client';

import { countOf } from '@askalert/core';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { formatNairaFromKobo } from '../lib/format-naira';
import { can } from '../lib/permissions';
import { featureName } from '../lib/phase14';
import { PRIZE_SIDE, PRIZE_STATUS, PRIZE_TYPE, drawSchema, keyWords, prizeProblem, prizeSchema, type PrizeCampaign, type PrizeData, type PrizeDraw } from '../lib/prize-admin';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';
import { LongText } from './club-form';
import { PrizeChecklist, PrizeEditor, PrizePicture, type PrizeCall } from './prize-campaign-editor';
import { PrizeDrawDesk } from './prize-draw-desk';

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });
export type Ask = { title: string; text: string; fn: string; args: Record<string, unknown>; label: string; done: string; danger: boolean; noReason?: boolean };

export function PrizeCampaignCard({ campaign: c, editable, onEdit, onCopy, onAsk, call, reload }: { campaign: PrizeCampaign; editable: boolean; onEdit: () => void; onCopy?: () => void; onAsk: (a: Ask) => void; call: PrizeCall; reload: () => Promise<void> }) {
  const draft = c.status === 'DRAFT';
  const ready = Object.values(c.checks).every(Boolean);
  return (
    <Panel title={c.title}>
      <div className="space-y-3 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <StatusBadge status={c.status === 'LIVE' ? 'active' : 'off'}>{PRIZE_STATUS[c.status]}</StatusBadge>
          <span>{PRIZE_TYPE[c.prize_type]} worth {formatNairaFromKobo(c.prize_value_kobo)}. {PRIZE_SIDE[c.eligible_mode]}.</span>
        </p>
        <p>From {c.starts_on}. Entries close {when(c.closes_at)}. Ends {when(c.ends_at)}.</p>
        <p>One ticket for {c.entries_per_referrals} cleared friends, at most {c.max_entries_per_user} each. {c.min_job_value_kobo ? `First job of ${formatNairaFromKobo(c.min_job_value_kobo)} or more. ` : ''}{c.free_entry_enabled ? 'A free entry is allowed.' : 'No free entry.'}</p>
        {draft ? null : <p>{countOf(c.entries, 'ticket')} in, {c.removed} removed. Terms version {c.terms_version}.</p>}
        {c.cancel_reason ? <p>Cancelled: {c.cancel_reason}</p> : null}
        {c.seed_commitment ? <p className="break-all">Seed hash: <span className="font-mono text-xs">{c.seed_commitment}</span></p> : null}
        {draft ? <PrizeChecklist campaign={c} /> : null}
        {draft && editable ? <PrizePicture campaign={c} call={call} reload={reload} /> : null}
        {editable ? (
          <div className="flex flex-wrap gap-2">
            {draft ? <Button type="button" variant="secondary" className="min-h-11" onClick={onEdit}>Change</Button> : null}
            {draft && !c.seed_commitment ? <Button type="button" variant="secondary" className="min-h-11" onClick={() => void call('admin_prize_make_seed', { p_id: c.id }, 'Seed made. Only its hash is shown.')}>Make the seed</Button> : null}
            {draft ? <Button type="button" className="min-h-11" disabled={!ready} onClick={() => onAsk({ title: 'Go live?', text: 'After this the prize, dates, limits and terms cannot be changed. People see the draw only while the Prize Draw switch is on.', fn: 'admin_prize_go_live', args: { p_id: c.id }, label: 'Go live', done: 'Live.', danger: false })}>Go live</Button> : null}
            {['DRAFT', 'LIVE', 'CLOSED'].includes(c.status) ? <Button type="button" variant="ghost" className="min-h-11" onClick={() => onAsk({ title: 'Cancel this draw?', text: 'There will be no winner. The tickets stay on record. This cannot be undone. Everyone can read the reason you write here on the draw page, so do not write a name or anything private.', fn: 'admin_prize_cancel', args: { p_id: c.id }, label: 'Cancel the draw', done: 'Cancelled.', danger: true })}>Cancel the draw</Button> : null}
            {['DRAWN', 'FULFILLED', 'CANCELLED'].includes(c.status) && onCopy ? <Button type="button" variant="secondary" className="min-h-11" onClick={onCopy}>New draw with this prize</Button> : null}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function SignOff({ data, editable, call }: { data: PrizeData; editable: boolean; call: PrizeCall }) {
  const [note, setNote] = useState('');
  const [place, setPlace] = useState('');
  return (
    <Panel title="Legal sign-off" description="The switch and every draw stay locked until the lawyer’s written answer is recorded. A record cannot be changed or removed.">
      <div className="space-y-3 text-sm">
        {data.signoffs.length === 0 ? <Notice tone="warning">Nothing recorded yet.</Notice> : (
          <ul className="space-y-2">{data.signoffs.map((s) => <li key={s.id} className="rounded-xl border border-border p-3"><p className="whitespace-pre-line break-words">{s.note}</p><p className="text-xs text-muted-foreground">{when(s.at)}{s.document ? `. Kept at: ${s.document}` : ''}</p></li>)}</ul>
        )}
        {editable ? (
          <>
            <LongText label="What the lawyer said" value={note} max={1000} hint="At least 20 letters. Who answered, when, and what is allowed." onChange={setNote} />
            <Input label="Where the letter is kept" value={place} maxLength={300} onChange={(e) => setPlace(e.target.value)} />
            <Button type="button" variant="secondary" className="min-h-11" disabled={note.trim().length < 20} onClick={() => void call('admin_record_legal_signoff', { p_note: note, p_document: place || null }, 'Recorded.').then((ok) => { if (ok) { setNote(''); setPlace(''); } })}>Record sign-off</Button>
          </>
        ) : null}
      </div>
    </Panel>
  );
}

export function PrizeAdminView() {
  const { role } = useAdminStore();
  const [data, setData] = useState<PrizeData | null>(null);
  const [draws, setDraws] = useState<PrizeDraw[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [copy, setCopy] = useState<PrizeCampaign | undefined>();
  const [asking, setAsking] = useState<Ask | null>(null);
  const [reason, setReason] = useState('');
  const [short, setShort] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const editable = can(role, 'admin_save_prize_campaign');

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice({ text: 'Sign in required.', ok: false });
    const [res, ran] = await Promise.all([adminRpc(client, 'admin_prize_campaigns'), adminRpc(client, 'admin_prize_draws')]);
    const parsed = prizeSchema.safeParse(res.data);
    const drawn = drawSchema.safeParse(ran.data);
    if (res.error || !parsed.success || ran.error || !drawn.success) return setNotice({ text: 'Could not read the draws.', ok: false });
    setData(parsed.data);
    setDraws(drawn.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const call: PrizeCall = async (fn, args, done) => {
    const client = adminBrowserClient();
    if (!client) return false;
    const { error } = await adminRpc(client, fn, args);
    setNotice(error ? { text: prizeProblem(error.message), ok: false } : { text: done, ok: true });
    await load();
    return !error;
  };
  const answer = async (a: Ask) => {
    await call(a.fn, a.noReason ? a.args : { ...a.args, p_reason: reason.trim() }, a.done);
    setAsking(null);
    setReason('');
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Prize Draw" description="Draws for people who brought friends. Staff cannot change a ticket, the seed, the public number or the winner."
        actions={editable && editing === null ? <Button type="button" className="min-h-11" onClick={() => { setCopy(undefined); setEditing('new'); }}>New draw</Button> : null} />
      {notice ? <Notice tone={notice.ok ? 'success' : 'warning'}>{notice.text}</Notice> : null}
      {data === null ? <LoadingRows rows={4} /> : (
        <>
          <Notice>{featureName('prize_draw_enabled')} is {data.on ? 'on. People see a live draw.' : 'off. Nobody outside staff sees any of this.'} The switch is under Settings, Features, Features.</Notice>
          {keyWords(data.key) ? <Notice tone="warning">{keyWords(data.key)}</Notice> : null}
          {editing === 'new' ? <PrizeEditor key={copy?.id ?? 'new'} copy={copy} call={call} onClose={() => setEditing(null)} /> : null}
          {data.campaigns.map((c) => editing === c.id
            ? <PrizeEditor key={c.id} campaign={c} call={call} onClose={() => setEditing(null)} />
            : (
              <div key={c.id} className="space-y-3">
                <PrizeCampaignCard campaign={c} editable={editable} call={call} reload={load} onEdit={() => setEditing(c.id)} onCopy={() => { setCopy(c); setEditing('new'); }} onAsk={setAsking} />
                <PrizeDrawDesk campaign={c} draw={draws.find((d) => d.campaign_id === c.id)} role={role} call={call} reload={load} onAsk={setAsking} />
              </div>
            ))}
          {data.campaigns.length === 0 && editing === null ? <p className="text-sm text-muted-foreground">No draw yet.</p> : null}
          <SignOff data={data} editable={editable} call={call} />
        </>
      )}
      <ConfirmDialog open={asking !== null} danger={asking?.danger ?? false} title={asking?.title ?? ''} description={asking?.text} confirmLabel={asking?.label ?? ''} cancelLabel="Go back"
        onCancel={() => { setAsking(null); setShort(false); }} onConfirm={() => (asking && (asking.noReason || reason.trim().length >= 5) ? void answer(asking) : setShort(true))}>
        {asking?.noReason ? null : <Input label="Reason" hint="At least 5 characters." error={short && reason.trim().length < 5 ? 'Write a reason first.' : undefined} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}
      </ConfirmDialog>
    </div>
  );
}
