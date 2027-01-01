'use client';

/** Security (H25 A and B): the log, the blocks, the detectors and who may see all this. The server checks the permission each time. */
import { Button, Input, Select, cn } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { BLOCK_TIMES, BLOCK_WORDS, RESPONSE_WORDS, eventLine, logSchema, securityProblem, setupSchema, type BlockType, type SecurityBlock, type SecurityEvent, type SecurityLog, type SecurityRule, type SecuritySetup } from '../lib/security';
import { adminBrowserClient } from '../lib/supabase-browser';
import { SEVERITY } from '../lib/trust';
import { ConfirmDialog, EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, Pagination, Panel, StatGrid, StatTile, StatusBadge } from './admin-ui';
import { SectionTabs } from './section-tabs';
import { SEVERITY_EDGE, useSecurity } from './security-bell';

const time = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });
async function send(fn: string, args: Record<string, unknown>): Promise<string | null> {
  const client = adminBrowserClient();
  if (!client) return 'Not connected.';
  const { error } = await adminRpc(client, fn, args);
  return error ? securityProblem(error.message) : null;
}

type Ask = { title: string; words: string; go: string; danger?: boolean; time?: boolean; label?: boolean; run: (reason: string, minutes: number | null) => Promise<string | null> };
/** One question with a reason, for everything that changes something. */
function AskReason({ ask, onDone }: { ask: Ask | null; onDone: (done: boolean) => void }) {
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('1440');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReason(''); setProblem(null); setMinutes('1440'); }, [ask]);
  return (
    <ConfirmDialog open={ask !== null} title={ask?.title ?? ''} description={ask?.words} confirmLabel={ask?.go ?? ''} danger={ask?.danger} busy={busy} disabled={reason.trim().length < (ask?.label ? 2 : 5)} onCancel={() => onDone(false)}
      onConfirm={() => { if (!ask) return; setBusy(true); void ask.run(reason.trim(), minutes === '' ? null : Number(minutes)).then((said) => { setBusy(false); setProblem(said); if (!said) onDone(true); }); }}>
      <div className="space-y-3">
        {ask?.time ? <Select label="For how long" value={minutes} options={BLOCK_TIMES.map(([value, label]) => ({ value, label }))} onChange={(event) => setMinutes(event.target.value)} /> : null}
        <Input label={ask?.label ? 'Whose is it?' : 'Why?'} hint={ask?.label ? 'For example: Office internet.' : 'It goes in the audit log.'} value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
        {problem ? <Notice tone="danger">{problem}</Notice> : null}
      </div>
    </ConfirmDialog>
  );
}

export function EventRow({ event, isSuper, chosen, onDecide, onAsk }: { event: SecurityEvent; isSuper: boolean; chosen: boolean; onDecide: (id: number, status: 'acknowledged' | 'resolved') => void; onAsk: (ask: Ask) => void }) {
  const [open, setOpen] = useState(chosen);
  const targets: [BlockType, boolean][] = [['ip', Boolean(event.ip)], ['device', event.device !== ''], ['user', Boolean(event.user_id) && !event.staff]];
  return (
    <li className={cn('rounded-2xl border border-l-4 border-border/60 bg-card', SEVERITY_EDGE[event.severity])}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-start gap-3 rounded-2xl p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <span className="min-w-0 flex-1"><span className="block break-words text-sm font-bold text-foreground">{event.title}</span>
          <span className="block break-words text-xs text-muted-foreground">{[event.name, eventLine(event), time(event.last_at)].filter(Boolean).join(' · ')}</span></span>
        <span className="flex shrink-0 flex-col items-end gap-1"><StatusBadge tone={SEVERITY[event.severity].tone}>{SEVERITY[event.severity].label}</StatusBadge>{event.status === 'open' ? null : <span className="text-xs text-muted-foreground">{event.status === 'resolved' ? 'Resolved' : 'Seen'}</span>}</span>
      </button>
      {open ? (
        <div className="space-y-3 border-t border-border/60 p-3 text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">First seen</dt><dd>{time(event.at)}</dd>
            {event.ip ? <><dt className="text-muted-foreground">Address</dt><dd className="break-all">{event.ip}</dd></> : null}
            {event.device ? <><dt className="text-muted-foreground">Device</dt><dd>{event.device}…</dd></> : null}
            {event.user_id ? <><dt className="text-muted-foreground">{event.staff ? 'Staff' : 'Person'}</dt><dd>{event.staff ? event.name : <a className="font-semibold underline" href={`/users/detail/?id=${event.user_id}`}>{event.name}</a>}</dd></> : null}
            {event.decided_by ? <><dt className="text-muted-foreground">{event.status === 'resolved' ? 'Resolved by' : 'Seen by'}</dt><dd>{event.decided_by}{event.note ? `: ${event.note}` : ''}</dd></> : null}
          </dl>
          <div className="flex flex-wrap gap-2">
            {event.status === 'open' ? <Button variant="secondary" onClick={() => onDecide(event.id, 'acknowledged')}>I have seen it</Button> : null}
            {event.status !== 'resolved' ? <Button onClick={() => onDecide(event.id, 'resolved')}>Resolve</Button> : null}
            {targets.filter(([, has]) => has).map(([type]) => (
              <Button key={type} variant="ghost" onClick={() => onAsk({ title: `Block this ${BLOCK_WORDS[type].toLowerCase()}?`, danger: true, time: true, go: 'Block',
                words: type === 'ip' ? 'It cannot sign in, sign up, reset a password or make a request. Phone networks share one address, so other people may be blocked too.' : 'It cannot sign in, sign up, reset a password or make a request.',
                run: (p_reason, p_minutes) => send('admin_security_block', { p_type: type, p_value: '', p_minutes, p_reason, p_event: event.id }) })}>Block the {BLOCK_WORDS[type].toLowerCase()}</Button>
            ))}
            {isSuper && event.staff && event.ip ? <Button variant="ghost" onClick={() => onAsk({ title: 'Add to the staff list?', label: true, go: 'Add', words: 'A detector never blocks an address on this list.', run: (p_label) => send('admin_security_allow', { p_type: 'ip', p_value: '', p_label, p_event: event.id }) })}>This is ours</Button> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function SecurityLogView({ data }: { data?: SecurityLog }) {
  const { refresh } = useSecurity();
  const [view, setView] = useState<SecurityLog | null | undefined>(data);
  const [status, setStatus] = useState<'open' | 'acknowledged' | 'resolved' | 'all'>('open');
  const [severity, setSeverity] = useState('');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(0);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [wanted, setWanted] = useState<number | null>(null);
  useEffect(() => { const id = Number(new URLSearchParams(window.location.search).get('event')); if (id) { setWanted(id); setStatus('all'); } }, []);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const parsed = logSchema.safeParse(client ? (await adminRpc(client, 'admin_security_events', { p_status: status === 'all' ? null : status, p_severity: severity || null, p_kind: kind || null, p_page: page + 1 })).data : null);
    setView(parsed.success ? parsed.data : null);
  }, [status, severity, kind, page]);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  if (view === undefined) return <LoadingRows rows={5} />;
  if (view === null) return <ErrorState message="The security log did not load, or you may not see it." onRetry={() => void load()} />;
  const decide = (ids: number[], p_status: 'acknowledged' | 'resolved') => void send('admin_security_decide', { p_ids: ids, p_status }).then(() => { void load(); refresh(); });
  const open = view.rows.filter((row) => row.status === 'open').map((row) => row.id);
  return (
    <div className="space-y-4">
      {view.on ? null : <Notice>The security log is off, so nothing is collected. A super admin turns it on under Settings, Features.</Notice>}
      <StatGrid>{(['critical', 'high', 'medium', 'low'] as const).map((s) => <StatTile key={s} label={SEVERITY[s].label} value={view.counts[s]} tone={view.counts[s] > 0 ? SEVERITY[s].tone : 'neutral'} />)}</StatGrid>
      <FilterChips label="Status" value={status} onChange={(next) => { setStatus(next); setPage(0); }} options={[{ value: 'open', label: 'Open' }, { value: 'acknowledged', label: 'Seen' }, { value: 'resolved', label: 'Resolved' }, { value: 'all', label: 'All' }]} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Select label="Severity" value={severity} options={[{ value: '', label: 'All' }, ...(['critical', 'high', 'medium', 'low'] as const).map((value) => ({ value, label: SEVERITY[value].label }))]} onChange={(event) => { setSeverity(event.target.value); setPage(0); }} />
        <Select label="What" value={kind} options={[{ value: '', label: 'Everything' }, ...view.kinds.map((k) => ({ value: k.key, label: k.name }))]} onChange={(event) => { setKind(event.target.value); setPage(0); }} />
      </div>
      {open.length > 1 ? <Button variant="secondary" onClick={() => decide(open, 'acknowledged')}>I have seen these {open.length}</Button> : null}
      {view.rows.length === 0 ? <EmptyState title="Nothing here" description={view.on ? 'No event matches.' : undefined} /> : <ul className="space-y-2">{view.rows.map((event) => <EventRow key={event.id} event={event} isSuper={view.is_super} chosen={event.id === wanted} onDecide={(id, to) => decide([id], to)} onAsk={setAsk} />)}</ul>}
      {view.total > 30 ? <Pagination page={page} lastPage={Math.ceil(view.total / 30) - 1} onPrev={() => setPage(page - 1)} onNext={() => setPage(page + 1)} /> : null}
      <p className="text-xs text-muted-foreground">Kept for {view.keep_days} days.</p>
      <AskReason ask={ask} onDone={(done) => { setAsk(null); if (done) void load(); }} />
    </div>
  );
}

function useSetup(data?: SecuritySetup) {
  const [view, setView] = useState<SecuritySetup | null | undefined>(data);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const parsed = setupSchema.safeParse(client ? (await adminRpc(client, 'admin_security_setup')).data : null);
    setView(parsed.success ? parsed.data : null);
  }, []);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  return { view, load };
}

function BlockRow({ block, onAsk }: { block: SecurityBlock; onAsk: (ask: Ask) => void }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
      <span className="min-w-0"><b className="block break-all text-foreground">{block.name ?? block.value}{block.type === 'device' ? '…' : ''}</b>
        <span className="block text-muted-foreground">{BLOCK_WORDS[block.type]} · {block.source === 'auto' ? 'By a detector' : `By ${block.by ?? 'staff'}`} · {block.reason}</span>
        <span className="block text-muted-foreground">{block.live ? (block.expires_at ? `Ends ${time(block.expires_at)}` : 'For good') : `Ended${block.lift_reason ? `: ${block.lift_reason}` : ''}`}</span></span>
      {block.live ? <Button variant="secondary" onClick={() => onAsk({ title: 'Take this block off?', words: 'It can sign in and use AskAlert again at once.', go: 'Take off', run: (p_reason) => send('admin_security_unblock', { p_id: block.id, p_reason }) })}>Unblock</Button> : null}
    </li>
  );
}

export function SecurityBlocks({ data }: { data?: SecuritySetup }) {
  const { view, load } = useSetup(data);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [type, setType] = useState<BlockType>('ip');
  const [value, setValue] = useState('');
  const [past, setPast] = useState(false);
  if (view === undefined) return <LoadingRows rows={4} />;
  if (view === null) return <ErrorState message="The blocks did not load." onRetry={() => void load()} />;
  const live = view.blocks.filter((b) => b.live);
  const shown = past ? view.blocks.filter((b) => !b.live) : live;
  return (
    <div className="space-y-4">
      {view.on ? null : <Notice tone="warning">The security log is off, so no block counts right now.</Notice>}
      <Panel title="Blocking by itself" description={view.auto_on ? 'On: a detector set to “Block by itself” may block for 15 minutes, then 1 hour, 6 hours and 24 hours.' : 'Off: detectors only alert. Staff can still block below.'} tone={view.auto_on ? 'warning' : 'neutral'}>
        <Button variant="secondary" disabled={!view.auto_on && !live.some((b) => b.source === 'auto')} onClick={() => setAsk({ title: 'Turn off all auto-blocking?', danger: true, go: 'Turn off now', words: 'No detector blocks any more, and everything a detector blocked opens at once. Blocks made by staff stay.', run: (p_reason) => send('admin_security_stop_auto', { p_reason }) })}>Turn off all auto-blocking</Button>
      </Panel>
      <Panel title="Add a block" description="It stops sign-in, sign-up, password reset, new requests and WhatsApp messages. It never touches a payment or a booking.">
        <div className="grid items-end gap-3 sm:grid-cols-[12rem_1fr_auto]">
          <Select label="What" value={type} options={(['ip', 'user', 'phone'] as const).map((v) => ({ value: v, label: BLOCK_WORDS[v] }))} onChange={(event) => setType(event.target.value as BlockType)} />
          <Input label={type === 'ip' ? 'Address' : type === 'user' ? 'Account record ID' : 'Number'} placeholder={type === 'ip' ? '102.89.0.1' : type === 'phone' ? '0803 000 0000' : ''} value={value} onChange={(event) => setValue(event.target.value)} />
          <Button disabled={!value.trim()} onClick={() => setAsk({ title: `Block this ${BLOCK_WORDS[type].toLowerCase()}?`, danger: true, time: true, go: 'Block', words: type === 'ip' ? 'Phone networks share one address, so other people may be blocked too.' : 'The person sees a neutral message with a way to reach support.', run: (p_reason, p_minutes) => send('admin_security_block', { p_type: type, p_value: value.trim(), p_minutes, p_reason }).then((said) => { if (!said) setValue(''); return said; }) })}>Block</Button>
        </div>
      </Panel>
      <Panel title={past ? 'Ended blocks' : `Blocked now (${live.length})`} actions={<Button variant="ghost" onClick={() => setPast(!past)}>{past ? 'Show live' : 'Show ended'}</Button>}>
        {shown.length === 0 ? <p className="text-sm text-muted-foreground">{past ? 'None yet.' : 'Nobody is blocked.'}</p> : <ul className="divide-y divide-border/60">{shown.map((block) => <BlockRow key={block.id} block={block} onAsk={setAsk} />)}</ul>}
      </Panel>
      <Panel title="Staff list" description="A detector never blocks these. Only a super admin changes the list."
        actions={view.is_super && view.my_ip && !view.allow.some((a) => a.value === view.my_ip) ? <Button variant="secondary" onClick={() => setAsk({ title: 'Add this internet address?', label: true, go: 'Add', words: `You are on ${view.my_ip} now.`, run: (p_label) => send('admin_security_allow', { p_type: 'ip', p_value: view.my_ip, p_label }) })}>Add where I am now</Button> : undefined}>
        {view.allow.length === 0 ? <p className="text-sm text-muted-foreground">Empty. Add your office and home addresses before you let a detector block by itself.</p> : <ul className="divide-y divide-border/60">{view.allow.map((a) => <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-sm"><span className="min-w-0 break-all"><b>{a.label}</b> <span className="text-muted-foreground">{a.value}</span></span>{view.is_super ? <Button variant="ghost" onClick={() => void send('admin_security_disallow', { p_id: a.id }).then(() => load())}>Remove</Button> : null}</li>)}</ul>}
      </Panel>
      <AskReason ask={ask} onDone={(done) => { setAsk(null); if (done) void load(); }} />
    </div>
  );
}

function RuleRow({ rule, canEdit, onSaved }: { rule: SecurityRule; canEdit: boolean; onSaved: () => void }) {
  const [draft, setDraft] = useState({ threshold: String(rule.threshold), minutes: String(rule.minutes), response: rule.response });
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const single = rule.threshold === 1 && rule.minutes === 1;
  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2"><span className="min-w-0 flex-1"><b className="block text-foreground">{rule.name}</b><span className="block text-muted-foreground">{rule.explains}{single ? '' : ` Now: ${rule.threshold} in ${rule.minutes} minutes.`}</span></span>
        <StatusBadge tone={rule.response === 'block' ? 'warning' : rule.response === 'alert' ? 'info' : 'neutral'}>{RESPONSE_WORDS[rule.response]}</StatusBadge></div>
      {canEdit ? <Button variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Change'}</Button> : null}
      {open ? (
        <div className="space-y-3">
          {single ? null : <div className="grid grid-cols-2 gap-2"><Input label="How many" inputMode="numeric" value={draft.threshold} onChange={(event) => setDraft({ ...draft, threshold: event.target.value })} /><Input label="In minutes" inputMode="numeric" value={draft.minutes} onChange={(event) => setDraft({ ...draft, minutes: event.target.value })} /></div>}
          <Select label="What it does" value={draft.response} options={(rule.blocks ? (['off', 'alert', 'block'] as const) : (['off', 'alert'] as const)).map((value) => ({ value, label: RESPONSE_WORDS[value] }))} onChange={(event) => setDraft({ ...draft, response: event.target.value as SecurityRule['response'] })} />
          {draft.response === 'block' ? <Notice tone="warning">It works only while “Security: block by itself” is on under Settings, Features.{rule.blocks === 'ip' ? ' Phone networks share one address, so other people may be blocked too.' : ''}</Notice> : null}
          <Input label="Why?" hint="At least 5 characters." value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
          {problem ? <Notice tone="danger">{problem}</Notice> : null}
          <Button disabled={reason.trim().length < 5} onClick={() => void send('admin_security_rule', { p_key: rule.key, p_threshold: Number(draft.threshold) || 0, p_minutes: Number(draft.minutes) || 0, p_response: draft.response, p_reason: reason.trim() }).then((said) => { setProblem(said); if (!said) { setOpen(false); setReason(''); onSaved(); } })}>Save</Button>
        </div>
      ) : null}
    </li>
  );
}

function SecurityDetectors() {
  const { view, load } = useSetup();
  const [ask, setAsk] = useState<Ask | null>(null);
  if (view === undefined) return <LoadingRows rows={6} />;
  if (view === null) return <ErrorState message="The detectors did not load." onRetry={() => void load()} />;
  return (
    <div className="space-y-4">
      <Panel title="Detectors" description="Each one starts as “Alert only”.">{<ul className="divide-y divide-border/60">{view.rules.map((rule) => <RuleRow key={`${rule.key}${rule.response}${rule.threshold}${rule.minutes}`} rule={rule} canEdit={view.is_super} onSaved={() => void load()} />)}</ul>}</Panel>
      {view.is_super ? <Panel title="Who may see Security" description="Super admins always can. Give it to other staff here.">
        {view.people.length === 0 ? <p className="text-sm text-muted-foreground">There is no other staff.</p> : <ul className="divide-y divide-border/60">{view.people.map((p) => <li key={p.user_id} className="flex items-center justify-between gap-2 py-2 text-sm"><span><b>{p.name}</b> <span className="text-muted-foreground">{p.role.replace('admin_', '')}</span></span>
          <Button variant="secondary" onClick={() => setAsk({ title: p.on ? `Take Security away from ${p.name}?` : `Let ${p.name} see Security?`, words: 'They see internet addresses and may block for up to 30 days.', go: p.on ? 'Take away' : 'Allow', danger: p.on, run: (p_reason) => send('admin_set_security_access', { p_user: p.user_id, p_on: !p.on, p_reason }) })}>{p.on ? 'Take away' : 'Allow'}</Button></li>)}</ul>}
      </Panel> : null}
      <AskReason ask={ask} onDone={(done) => { setAsk(null); if (done) void load(); }} />
    </div>
  );
}

export function SecurityCenter() {
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Safety checks" title="Security" description="What looks wrong, who is blocked, and what AskAlert watches for." />
      <SectionTabs label="Security sections" sections={[{ id: 'log', label: 'Log', content: <SecurityLogView /> }, { id: 'blocks', label: 'Blocks', content: <SecurityBlocks /> }, { id: 'detectors', label: 'Detectors', content: <SecurityDetectors /> }]} />
    </div>
  );
}
