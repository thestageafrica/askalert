'use client';

import { countOf } from '@askalert/core';
import { Button, Input, Select } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { day, run } from '../lib/account-actions';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { KINDS, SEVERITY, actionLine, evidenceLine, flagSchema, type Flag } from '../lib/trust';
import { AccountPanel } from './account-panel';
import { ErrorState, LoadingRows, Notice, Panel, StatusBadge, Timeline } from './admin-ui';
import { RecordPeople } from './record-code';

const time = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });
const STATE: Record<string, string> = { suspended: 'Suspended', banned: 'Banned' };
type What = 'dismiss' | 'safe' | 'hold' | 'release' | 'done';
const WORDS: Record<What, { label: string; help: string }> = {
  dismiss: { label: 'Dismiss', help: 'Nothing is wrong. Rewards that wait for this flag open again, with the same amount.' },
  safe: { label: 'Mark safe', help: 'A family phone, an office or a shop. This device or network is skipped until the end date.' },
  hold: { label: 'Hold rewards', help: 'Plug and Prize Draw rewards of these accounts wait. They read "under review". Nothing is deleted.' },
  release: { label: 'Release', help: 'Rewards of these accounts open again, with the same amount.' },
  done: { label: 'Close: dealt with', help: 'Use this after you restricted, suspended or banned someone. Rewards that wait keep waiting.' },
};

/** One flag: why it was raised, who is linked, what happened when, and what staff can do. */
export function TrustFlag({ id, enforce, data, onClose }: { id: string; enforce: boolean; data?: Flag; onClose: () => void }) {
  const [flag, setFlag] = useState<Flag | null | undefined>(data);
  const [what, setWhat] = useState<What | null>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('90');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const parsed = flagSchema.safeParse(client ? (await adminRpc(client, 'admin_trust_flag', { p_flag: id })).data : null);
    setFlag(parsed.success ? parsed.data : null);
  }, [id]);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  const send = async () => {
    const client = adminBrowserClient();
    if (!client || !what) return;
    setBusy(true);
    const problem = await run(client, 'admin_trust_decide', { p_flag: id, p_what: what, p_reason: reason.trim(), p_days: Number(days) });
    setBusy(false);
    setSaid(problem ? { tone: 'danger', text: problem } : { tone: 'success', text: `${WORDS[what].label}: saved.` });
    if (!problem) { setWhat(null); setReason(''); await load(); }
  };
  const back = <Button variant="ghost" onClick={onClose}>← All flags</Button>;
  if (flag === undefined) return <div className="space-y-3">{back}<LoadingRows rows={4} /></div>;
  if (flag === null) return <div className="space-y-3">{back}<ErrorState message="This flag did not load." onRetry={() => void load()} /></div>;
  const held = flag.people.some((p) => p.held);
  const list: What[] = [...(flag.status === 'open' ? (['dismiss', ...(flag.safe_kind ? ['safe' as const] : []), 'done'] as const) : []), ...(flag.people.length > 0 ? ([held ? 'release' : 'hold'] as const) : [])];
  return (
    <div className="space-y-4">
      {back}
      <Panel title={flag.title} actions={<StatusBadge tone={SEVERITY[flag.severity].tone}>{SEVERITY[flag.severity].label}</StatusBadge>}>
        <div className="space-y-2 text-sm">
          <p className="text-foreground">{flag.explains}</p>
          <p className="text-muted-foreground">{evidenceLine({ evidence: flag.evidence, people: flag.people.length })}{flag.strong > 0 ? ` · ${countOf(flag.strong, 'strong signal')}` : ''} · score {flag.score}</p>
          <p className="font-semibold text-foreground">{actionLine(flag, enforce)}</p>
          <p className="text-xs text-muted-foreground">First seen {time(flag.first_at)}, last {time(flag.at)}</p>
          {flag.status !== 'open' ? <Notice tone="info">{flag.status === 'dismissed' ? 'Dismissed' : flag.status === 'safe' ? 'Marked safe' : 'Dealt with'}{flag.decided_at ? ` ${day(flag.decided_at)}` : ''} by {flag.by ?? 'staff'}: {flag.reason}</Notice> : null}
        </div>
      </Panel>
      <Panel title="What to do">
        <div className="space-y-3">
          {flag.can_act ? (
            <div className="flex flex-wrap gap-2">{list.map((w) => <Button key={w} variant="secondary" aria-pressed={what === w} onClick={() => { setWhat(what === w ? null : w); setSaid(null); }}>{WORDS[w].label}</Button>)}</div>
          ) : <p className="text-sm text-muted-foreground">Your role can look at this. Support and super admins decide.</p>}
          {what ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{WORDS[what].help}</p>
              {what === 'safe' ? <Select label="Safe for" value={days} options={[['30', '30 days'], ['90', '90 days'], ['365', '1 year']].map(([value, label]) => ({ value: value!, label: label! }))} onChange={(event) => setDays(event.target.value)} /> : null}
              <Input label="Why?" hint="At least 5 characters. Staff only." value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
              <Button disabled={busy || reason.trim().length < 5} onClick={() => void send()}>{WORDS[what].label}</Button>
            </div>
          ) : null}
          {said ? <Notice tone={said.tone}>{said.text}</Notice> : null}
        </div>
      </Panel>
      {flag.people.length > 0 ? (
        <Panel title={`Linked accounts (${flag.people.length})`}>
          <ul className="space-y-2">
            {flag.people.map((p) => (
              <li key={p.user_id} className="rounded-2xl border border-border/60 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0"><RecordPeople id={p.user_id} /> <a className="inline-flex min-h-11 items-center font-semibold text-orange-text underline underline-offset-2" href={`/users/detail/?id=${p.user_id}`}>Open</a></span>
                  <span className="flex flex-wrap gap-1.5">{STATE[p.state] ? <StatusBadge tone="danger">{STATE[p.state]}</StatusBadge> : null}{p.held ? <StatusBadge tone="warning">Rewards wait</StatusBadge> : null}</span>
                </div>
                <p className="text-xs text-muted-foreground">Joined {day(p.joined)}</p>
                {flag.can_act ? <Button variant="ghost" aria-expanded={open === p.user_id} onClick={() => setOpen(open === p.user_id ? null : p.user_id)}>{open === p.user_id ? 'Close' : 'Restrict, suspend or ban'}</Button> : null}
                {open === p.user_id ? <AccountPanel userId={p.user_id} /> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel title="What happened">
        <Timeline empty="No events are kept for this flag any more." items={flag.timeline.map((e) => ({
          key: String(e.id), title: `${KINDS[e.kind] ?? e.kind}${e.times > 1 ? `, ${countOf(e.times, 'time')}` : ''}`, meta: time(e.at), tone: e.kind === 'failed_sign_in' ? 'warning' as const : 'neutral' as const,
          detail: [e.device ? `device ${e.device}` : null, [e.browser, e.os].filter(Boolean).join(' on ') || null, e.ip ? `address ${e.ip}` : null, e.country || null].filter(Boolean).join(' · '),
        }))} />
        {!flag.raw_ip ? <p className="mt-2 text-xs text-muted-foreground">Only a super admin sees full addresses.</p> : null}
      </Panel>
    </div>
  );
}
