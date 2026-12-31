'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { featureName, featureSwitchesSchema, type FeatureSwitch } from '../lib/phase14';
import { budgetWords, plugChecklistSchema, plugProblem, plugReportSchema, type PlugBudget, type PlugChecklist } from '../lib/plug-admin';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, Notice, StatusBadge } from './admin-ui';
import { LongText } from './club-form';
import { Gate } from './gate';

const KEYS = ['plug_enabled', 'plug_referral_code_field'];
/** What a person should know before pressing the button. */
export const switchEffect = (key: string, turnOn: boolean): string => {
  if (key === 'plug_enabled') {
    return turnOn
      ? 'People get invite codes and rewards start being given, up to the budget. Check that the privacy and terms wording is approved first.'
      : 'Codes, invite links and new rewards stop at once. Rewards people already have stay.';
  }
  return turnOn ? 'The sign-up page shows a box for a referral code. It only shows while Plug Track is on.' : 'The box for a referral code goes away from the sign-up page. Invite links keep working.';
};

export function BudgetNote({ budget }: { budget: PlugBudget }) {
  return <Notice tone={budget.level === 'ok' ? 'info' : 'warning'}>{budgetWords(budget)}</Notice>;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

/** What must be done before Plug can be turned on. The server refuses the switch without it, whatever this shows. */
export function PlugGoLive({ list, onRecord }: { list: PlugChecklist; onRecord: (note: string, page: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const [page, setPage] = useState('');
  return (
    <div className="space-y-3 rounded-xl border border-border p-3 text-sm">
      <p className="flex flex-wrap items-center justify-between gap-2 font-semibold">Before Plug Track goes on
        <StatusBadge status={list.privacy ? 'active' : 'off'}>{list.privacy ? 'Ready' : 'Not ready'}</StatusBadge></p>
      {list.privacy ? (
        <p className="break-words">The published Privacy Policy covers the card mark. Recorded on {day(list.privacy.at)}. {list.privacy.page ? `Page: ${list.privacy.page}. ` : ''}{list.privacy.note}</p>
      ) : (
        <>
          <p>The published Privacy Policy must say that a one-way mark is made from the payer’s card. The sentence is in docs/LEGAL_WORDING_NEEDED.md. Plug Track stays locked until this is recorded here.</p>
          <Gate rpc="admin_plug_confirm_privacy">
            <LongText label="What was published, and when" value={note} max={1000} hint="At least 20 letters. A record cannot be changed or removed." onChange={setNote} />
            <Input label="Address of the policy page" placeholder="https://" value={page} maxLength={300} onChange={(e) => setPage(e.target.value)} />
            <Button type="button" variant="secondary" className="min-h-11" disabled={note.trim().length < 20 || !page.trim().startsWith('https://')} onClick={() => void onRecord(note, page)}>Record it</Button>
          </Gate>
        </>
      )}
      <p className="text-muted-foreground">Card marks are deleted after {list.card_days} days. The number is in the settings below.</p>
    </div>
  );
}

/** The words in a person's invite. Their own code and link go in where {code} and {link} stand. */
export function PlugShareText({ saved, onSave }: { saved: string; onSave: (text: string, reason: string) => Promise<void> }) {
  const [text, setText] = useState(saved);
  const [reason, setReason] = useState('');
  useEffect(() => setText(saved), [saved]);
  const missing = ['{code}', '{link}'].filter((part) => !text.includes(part));
  const words = text.trim();
  return (
    <div className="space-y-3 rounded-xl border border-border p-3 text-sm">
      <p className="font-semibold">Words people share with their invite</p>
      <p className="break-words rounded-lg bg-card-muted p-2 text-muted-foreground">{saved}</p>
      <Gate rpc="admin_save_plug_share_text">
        <LongText label="New words" value={text} max={400} hint="Keep {code} and {link}: each person’s own code and link go in there. No other web address, and no promise of money." onChange={setText} />
        {missing.length ? <p role="status" className="font-semibold">Missing: {missing.join(' and ')}</p> : null}
        <Input label="Reason" hint="At least 10 characters." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        <Button type="button" variant="secondary" className="min-h-11" disabled={missing.length > 0 || words.length < 20 || words === saved || reason.trim().length < 10} onClick={() => void onSave(words, reason.trim()).then(() => setReason(''))}>Save the words</Button>
      </Gate>
    </div>
  );
}

/** The two Plug switches and the running budget, above the Plug settings. Each change is confirmed with a reason. */
export function PlugSwitches() {
  const [rows, setRows] = useState<FeatureSwitch[]>([]);
  const [budget, setBudget] = useState<PlugBudget | null>(null);
  const [list, setList] = useState<PlugChecklist | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const [asking, setAsking] = useState<FeatureSwitch | null>(null);
  const [reason, setReason] = useState('');
  const [short, setShort] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return;
    const [switches, report, checks, words] = await Promise.all([adminRpc(client, 'admin_get_feature_switches'), adminRpc(client, 'admin_plug_report'), adminRpc(client, 'admin_plug_checklist'), adminRpc(client, 'admin_plug_share_text')]);
    const said = (words.data as { text?: unknown } | null)?.text;
    if (typeof said === 'string') setShare(said);
    const ready = plugChecklistSchema.safeParse(checks.data);
    if (ready.success) setList(ready.data);
    const parsed = featureSwitchesSchema.safeParse(switches.data);
    const money = plugReportSchema.safeParse(report.data);
    if (parsed.success) setRows(parsed.data.filter((row) => KEYS.includes(row.key)));
    if (money.success) setBudget(money.data.budget);
    if (!parsed.success && !money.success) setNotice('Could not read the Plug Track switches.');
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(row: FeatureSwitch) {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const res = await adminRpc(client, 'admin_set_feature_switch', { p_key: row.key, p_enabled: !row.enabled, p_reason: reason.trim() });
    setBusy(false);
    setAsking(null);
    setReason('');
    setNotice(res.error ? (res.error.message.includes('plug_privacy_required') ? plugProblem(res.error.message) : 'That switch could not be changed.') : `${featureName(row.key)} is now ${row.enabled ? 'off' : 'on'}.`);
    await load();
  }

  async function record(note: string, page: string) {
    const client = adminBrowserClient();
    if (!client) return;
    const res = await adminRpc(client, 'admin_plug_confirm_privacy', { p_note: note.trim(), p_page: page.trim() });
    setNotice(res.error ? plugProblem(res.error.message) : 'Recorded. Plug Track can now be turned on.');
    await load();
  }

  async function saveShare(text: string, why: string) {
    const client = adminBrowserClient();
    if (!client) return;
    const res = await adminRpc(client, 'admin_save_plug_share_text', { p_text: text, p_reason: why });
    setNotice(res.error ? (res.error.message.includes('share_text_invalid') ? 'Those words cannot be used. Keep {code} and {link}, use no other web address, and promise no money.' : 'The words could not be saved.') : 'Saved. New invites use these words now.');
    await load();
  }

  return (
    <div className="mb-3 space-y-2">
      {notice ? <Notice>{notice}</Notice> : null}
      {budget ? <BudgetNote budget={budget} /> : null}
      {list ? <PlugGoLive list={list} onRecord={record} /> : null}
      {rows.map((row) => (
        <div key={row.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
          <span className="text-sm font-semibold">{featureName(row.key)}</span>
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={row.enabled ? 'active' : 'off'}>{row.enabled ? 'On' : 'Off'}</StatusBadge>
            <Gate rpc="admin_set_feature_switch">
              <Button type="button" variant="secondary" className="min-h-11" disabled={row.key === 'plug_enabled' && !row.enabled && !list?.privacy} onClick={() => setAsking(row)}>{row.enabled ? 'Turn off' : 'Turn on'}</Button>
            </Gate>
          </span>
        </div>
      ))}
      {share !== null ? <PlugShareText saved={share} onSave={saveShare} /> : null}
      <ConfirmDialog open={asking !== null} busy={busy} danger={asking?.enabled ?? false}
        title={asking ? `Turn ${asking.enabled ? 'off' : 'on'}: ${featureName(asking.key)}?` : ''}
        description={asking ? switchEffect(asking.key, !asking.enabled) : null}
        confirmLabel={asking?.enabled ? 'Turn off' : 'Turn on'}
        onCancel={() => { setAsking(null); setShort(false); }}
        onConfirm={() => (asking && reason.trim().length >= 5 ? void save(asking) : setShort(true))}>
        <Input label="Reason" hint="At least 5 characters." error={short && reason.trim().length < 5 ? 'Write a reason first.' : undefined} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      </ConfirmDialog>
    </div>
  );
}
