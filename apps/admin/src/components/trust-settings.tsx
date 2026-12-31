'use client';

import { Button, Input, Select } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { day, run } from '../lib/account-actions';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ACTIONS, SEVERITY, allowedActions, allowedSeverities, settingsSchema, span, type Rule, type Severity, type TrustSettings as Settings } from '../lib/trust';
import { EmptyState, ErrorState, LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

type Save = (fn: string, args: Record<string, unknown>) => Promise<string | null>;

function RuleRow({ rule, canEdit, save }: { rule: Rule; canEdit: boolean; save: Save }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ threshold: String(rule.threshold), minutes: String(rule.minutes), severity: rule.severity, score: String(rule.score), action: rule.action, enabled: rule.enabled });
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const whole = (value: string) => /^\d{1,6}$/.test(value);
  const ok = whole(draft.threshold) && whole(draft.minutes) && whole(draft.score) && reason.trim().length >= 5;
  return (
    <li className="space-y-2 rounded-2xl border border-border/60 p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 font-bold text-foreground">{rule.name}</p>
        <StatusBadge tone={rule.enabled ? SEVERITY[rule.severity].tone : 'neutral'}>{rule.enabled ? SEVERITY[rule.severity].label : 'Off'}</StatusBadge>
      </div>
      <p className="text-xs text-muted-foreground">{rule.explains}</p>
      <p className="text-xs text-foreground">{rule.threshold} in {span(rule.minutes)} · {ACTIONS[rule.action] ?? rule.action}</p>
      {canEdit ? <Button variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Change'}</Button> : null}
      {open ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Input label="How many" inputMode="numeric" value={draft.threshold} onChange={(event) => setDraft({ ...draft, threshold: event.target.value })} />
            <Input label="In minutes" inputMode="numeric" value={draft.minutes} hint={whole(draft.minutes) ? span(Number(draft.minutes)) : undefined} onChange={(event) => setDraft({ ...draft, minutes: event.target.value })} />
          </div>
          <Select label="Severity" value={draft.severity} options={allowedSeverities(rule).map((value) => ({ value, label: SEVERITY[value].label }))} onChange={(event) => setDraft({ ...draft, severity: event.target.value as Severity })} />
          <Input label="Score (0 to 100)" inputMode="numeric" value={draft.score} onChange={(event) => setDraft({ ...draft, score: event.target.value })} />
          <Select label="What it does" value={draft.action} options={allowedActions(rule).map((value) => ({ value, label: ACTIONS[value]! }))} onChange={(event) => setDraft({ ...draft, action: event.target.value })} />
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-4 accent-orange-500" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />This rule is on</label>
          <Input label="Why?" hint="At least 5 characters." value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
          {problem ? <Notice tone="danger">{problem}</Notice> : null}
          <Button disabled={!ok} onClick={async () => {
            const said = await save('admin_save_trust_rule', { p_key: rule.key, p_threshold: Number(draft.threshold), p_minutes: Number(draft.minutes), p_severity: draft.severity, p_score: Number(draft.score), p_action: draft.action, p_enabled: draft.enabled, p_reason: reason.trim() });
            setProblem(said);
            if (!said) { setOpen(false); setReason(''); }
          }}>Save the rule</Button>
        </div>
      ) : null}
    </li>
  );
}

export function TrustSettings({ data }: { data?: Settings }) {
  const [view, setView] = useState<Settings | null | undefined>(data);
  const [keep, setKeep] = useState({ raw: '', months: '', reason: '' });
  const [lifting, setLifting] = useState<{ id: string; reason: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const parsed = settingsSchema.safeParse(client ? (await adminRpc(client, 'admin_trust_settings', {})).data : null);
    setView(parsed.success ? parsed.data : null);
  }, []);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  const save: Save = async (fn, args) => {
    const client = adminBrowserClient();
    const said = client ? await run(client, fn, args) : 'You are not signed in.';
    if (!said) await load();
    return said;
  };
  if (view === undefined) return <LoadingRows rows={4} />;
  if (view === null) return <ErrorState message="The settings did not load." onRetry={() => void load()} />;
  const raw = keep.raw || String(view.raw_days);
  const months = keep.months || String(view.keep_months);
  return (
    <div className="space-y-4">
      <Panel title="Watching or acting" actions={<StatusBadge tone={view.enforce ? 'success' : 'warning'}>{!view.on ? 'Off' : view.enforce ? 'Acting' : 'Watching only'}</StatusBadge>}>
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>The three switches are under Settings, Features. “Trust signals” collects and ranks. “Act on trust flags” lets the rules do what they say. “Suspend by itself” is only for Critical flags with two strong signals, and staff still see every one.</p>
          <p>{view.events_today} events kept today.{view.last_run ? ` Last check ${new Date(view.last_run).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' })}.` : ' No check has run yet.'}</p>
        </div>
      </Panel>
      <Panel title="Rules">
        <ul className="space-y-2">{view.rules.map((rule) => <RuleRow key={`${rule.key}${rule.threshold}${rule.minutes}${rule.action}${rule.severity}${rule.enabled}`} rule={rule} canEdit={view.can_edit} save={save} />)}</ul>
      </Panel>
      <Panel title="Marked safe">
        {view.safe.length === 0 ? <EmptyState title="Nothing is marked safe" description="Mark a family phone or an office safe from its flag." /> : (
          <ul className="space-y-2">{view.safe.map((s) => (
            <li key={s.id} className="rounded-2xl border border-border/60 p-3 text-sm">
              <p className="break-words font-bold text-foreground">{s.kind === 'device' ? 'Device' : 'Network'} {s.name}</p>
              <p className="break-words text-xs text-muted-foreground">{s.reason} · until {day(s.until)}{s.by ? ` · by ${s.by}` : ''}</p>
              <Button variant="ghost" onClick={() => setLifting(lifting?.id === s.id ? null : { id: s.id, reason: '' })}>Remove</Button>
              {lifting?.id === s.id ? (
                <div className="space-y-2">
                  <Input label="Why?" hint="At least 5 characters." value={lifting.reason} maxLength={300} onChange={(event) => setLifting({ id: s.id, reason: event.target.value })} />
                  <Button variant="secondary" disabled={lifting.reason.trim().length < 5} onClick={async () => { const said = await save('admin_trust_unsafe', { p_id: s.id, p_reason: lifting.reason.trim() }); setProblem(said); if (!said) setLifting(null); }}>Look at it again</Button>
                </div>
              ) : null}
            </li>
          ))}</ul>
        )}
        {problem ? <Notice tone="danger">{problem}</Notice> : null}
      </Panel>
      <Panel title="How long signals are kept">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Input label="Address, days" inputMode="numeric" disabled={!view.can_edit} value={raw} onChange={(event) => setKeep({ ...keep, raw: event.target.value })} />
            <Input label="The rest, months" inputMode="numeric" disabled={!view.can_edit} value={months} onChange={(event) => setKeep({ ...keep, months: event.target.value })} />
          </div>
          <p className="text-xs text-muted-foreground">After the first time only a salted hash and the network stay. After the second everything goes. This runs every night.</p>
          {view.can_edit ? (
            <>
              <Input label="Why?" hint="At least 5 characters." value={keep.reason} maxLength={300} onChange={(event) => setKeep({ ...keep, reason: event.target.value })} />
              <Button variant="secondary" disabled={keep.reason.trim().length < 5 || !/^\d{1,3}$/.test(raw) || !/^\d{1,2}$/.test(months)} onClick={async () => { const said = await save('admin_save_trust_retention', { p_raw_days: Number(raw), p_keep_months: Number(months), p_reason: keep.reason.trim() }); setProblem(said); if (!said) setKeep({ raw: '', months: '', reason: '' }); }}>Save</Button>
            </>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}
