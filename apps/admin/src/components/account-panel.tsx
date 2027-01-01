'use client';

import { countOf } from '@askalert/core';
import { Button, Input, Select } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { ACTION_WORDS, ALL_REASONS, FEATURES, REASONS, RESTORE_REASONS, accountSchema, day, featureNames, modeWords, pauseDays, run, type AccountAction, type AccountView } from '../lib/account-actions';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';
import { adminBrowserClient } from '../lib/supabase-browser';
import { TrustPersonLines } from './trust-person';
import { ConfirmDialog, ErrorState, LoadingRows, Notice, Panel, StatusBadge, Timeline } from './admin-ui';

const LABEL: Record<AccountAction, string> = { restrict: 'Restrict', suspend: 'Suspend', ban: 'Ban', restore: 'Restore' };
const TONE = { active: 'success', suspended: 'warning', banned: 'danger' } as const;

function ActionForm({ action, canBan, longest, onDone, onCancel, send }: { action: AccountAction; canBan: boolean; longest: number; onDone: () => void; onCancel: () => void; send: (args: Record<string, unknown>) => Promise<string | null> }) {
  const reasons = action === 'restore' ? RESTORE_REASONS : REASONS;
  const [reason, setReason] = useState(Object.keys(reasons)[0]!);
  const [note, setNote] = useState('');
  const [link, setLink] = useState('');
  const [days, setDays] = useState(() => String(canBan ? (action === 'suspend' ? 7 : 14) : Math.min(action === 'suspend' ? 7 : 14, longest)));
  const [features, setFeatures] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const timed = action === 'restrict' || action === 'suspend';
  const spans = [...pauseDays(canBan ? null : longest).map((n) => [String(n), n === 365 ? '1 year' : countOf(n, 'day')]), ...(canBan && action === 'suspend' ? [['', 'No end date']] : [])];
  const go = async () => {
    setBusy(true);
    const said = await send({ p_action: action, p_reason: reason, p_note: note.trim(), p_days: timed && days ? Number(days) : null, p_features: action === 'restrict' ? features : [], p_link: link.trim() });
    setBusy(false);
    setSure(false);
    if (said) setProblem(said);
    else onDone();
  };
  return (
    <div className="space-y-3 rounded-2xl border border-border/60 bg-card-muted/40 p-3">
      {action === 'restrict' ? (
        <fieldset>
          <legend className="text-xs font-semibold text-muted-foreground">Pause these features</legend>
          <div className="mt-1 grid gap-1.5 sm:grid-cols-2">
            {Object.entries(FEATURES).map(([key, label]) => (
              <label key={key} className="flex min-h-11 items-center gap-2 rounded-xl border border-border/60 bg-card px-3 text-sm">
                <input type="checkbox" className="size-4 accent-orange-500" checked={features.includes(key)} onChange={(event) => setFeatures((list) => (event.target.checked ? [...list, key] : list.filter((f) => f !== key)))} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      <Select label="Reason" value={reason} options={Object.entries(reasons).map(([value, label]) => ({ value, label }))} onChange={(event) => setReason(event.target.value)} />
      {timed ? <Select label="For how long" value={days} options={spans.map(([value, label]) => ({ value: value!, label: label! }))} onChange={(event) => setDays(event.target.value)} /> : null}
      <Input label={reason === 'other' ? 'Note (required)' : 'Note (optional)'} hint="Staff only. The person reads the reason, never the note." value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
      {action === 'restore' ? null : <Input label="Link to the evidence (optional)" hint="A page in Admin or an https link." value={link} maxLength={300} onChange={(event) => setLink(event.target.value)} />}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || (action === 'restrict' && features.length === 0) || (reason === 'other' && note.trim().length < 5)} onClick={() => setSure(true)}>{LABEL[action]}</Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
      <ConfirmDialog open={sure} busy={busy} danger={action !== 'restore'} title={`${LABEL[action]} this account?`} confirmLabel={LABEL[action]} onCancel={() => setSure(false)} onConfirm={() => void go()}
        description={action === 'restrict' ? 'The person keeps the rest of the app and can ask us to look again.'
          : action === 'restore' ? 'Every pause ends now and any open appeal is closed.'
          : 'They are signed out everywhere and can open only the appeal screen. Open bookings and refunds stay for staff to finish. Payouts wait and no amount changes.'} />
    </div>
  );
}

/** Status, the four actions, what is paused and what was done before. The server checks the role again on every one. */
export function AccountPanel({ userId, data, onView }: { userId: string; data?: AccountView; onView?: (view: AccountView) => void }) {
  const [view, setView] = useState<AccountView | null | undefined>(data);
  const [action, setAction] = useState<AccountAction | null>(null);
  const [lifting, setLifting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [said, setSaid] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setView(null);
    const parsed = accountSchema.safeParse((await adminRpc(client, 'admin_account_view', { p_user_id: userId })).data);
    setView(parsed.success ? parsed.data : null);
    // The page's own status chip follows what was just read, also right after an action.
    if (parsed.success) onView?.(parsed.data);
  }, [userId, onView]);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  const send = async (fn: string, args: Record<string, unknown>, done: string) => {
    const client = adminBrowserClient();
    const problem = client ? await run(client, fn, args) : 'You are not signed in.';
    setSaid(problem ? { tone: 'danger', text: problem } : { tone: 'success', text: done });
    if (!problem) { setLifting(null); setNote(''); await load(); }
    return problem;
  };
  if (view === undefined) return <Panel id="account" title="Account"><LoadingRows rows={2} /></Panel>;
  if (view === null) return <Panel id="account" title="Account"><ErrorState message="The account status did not load." onRetry={() => void load()} /></Panel>;
  const off = modeWords(view);
  const stopped = view.state !== 'active';
  const may = (a: AccountAction) => view.can_act && !view.staff && (a !== 'ban' || view.can_ban) && (a !== 'restore' || ((stopped || view.restrictions.length > 0) && (view.state !== 'banned' || view.can_ban)));
  return (
    <Panel id="account" title="Account" actions={<StatusBadge tone={view.restrictions.length > 0 && !stopped ? 'warning' : TONE[view.state]}>{stopped ? (view.state === 'banned' ? 'Banned' : 'Suspended') : view.restrictions.length > 0 ? 'Restricted' : 'Active'}</StatusBadge>}>
      <div className="space-y-4">
        {off ? <Notice tone="warning">{off}</Notice> : null}
        {stopped ? <p className="text-sm text-foreground">{ALL_REASONS[view.reason ?? ''] ?? view.reason}. {view.until ? `Until ${day(view.until)}.` : 'No end date.'}</p> : null}
        {view.appeal ? <Notice tone="info">They sent an appeal on {day(view.appeal.at)}. <a className="font-semibold text-orange-text underline" href="/appeals/">Open appeals</a></Notice> : null}
        {view.staff ? <Notice tone="info">This is a staff account. Take the staff role away before you restrict or suspend it.</Notice> : null}
        <div className="grid grid-cols-2 gap-2">
          {(['restrict', 'suspend', 'ban', 'restore'] as const).map((a) => (
            <Button key={a} variant="secondary" className={a === 'ban' ? '!text-danger' : undefined} disabled={!may(a)} aria-pressed={action === a} onClick={() => { setSaid(null); setAction(action === a ? null : a); }}>{LABEL[a]}</Button>
          ))}
        </div>
        {!view.can_act ? <p className="text-xs text-muted-foreground">Your role can look at this. Support and super admins can change it.</p> : !view.can_ban ? <p className="text-xs text-muted-foreground">Support can restrict for up to {countOf(view.restrict_days, 'day')} and suspend for up to {countOf(view.suspend_days, 'day')}. A super admin can do more.</p> : null}
        {said ? <Notice tone={said.tone}>{said.text}</Notice> : null}
        {action ? <ActionForm key={action} action={action} canBan={view.can_ban} longest={action === 'suspend' ? view.suspend_days : view.restrict_days} onCancel={() => setAction(null)} onDone={() => { setAction(null); setSaid({ tone: 'success', text: `${ACTION_WORDS[action]}.` }); void load(); }}
          send={async (args) => { const client = adminBrowserClient(); return client ? run(client, 'admin_account_action', { p_user_id: userId, ...args }) : 'You are not signed in.'; }} /> : null}

        {view.restrictions.length > 0 ? (
          <div>
            <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-muted-foreground">Active restrictions</h3>
            <ul className="space-y-2">
              {view.restrictions.map((r) => (
                <li key={r.id} className="rounded-2xl border border-border/60 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-foreground">{featureNames([r.feature])}: paused</p>
                      <p className="text-xs text-muted-foreground">Until {day(r.until)} · {(ALL_REASONS[r.reason] ?? r.reason).toLowerCase()} · by {r.by}</p>
                    </div>
                    {view.can_act ? <button type="button" className="min-h-11 shrink-0 px-2 text-sm font-bold text-orange-text underline underline-offset-2" onClick={() => { setLifting(lifting === r.id ? null : r.id); setNote(''); }}>Remove</button> : null}
                  </div>
                  {lifting === r.id ? (
                    <div className="mt-2 space-y-2">
                      <Input label="Why remove it?" hint="At least 5 characters." value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
                      <Button variant="secondary" disabled={note.trim().length < 5} onClick={() => void send('admin_lift_restriction', { p_restriction: r.id, p_note: note.trim() }, 'The restriction is removed.')}>Remove restriction</Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {stopped || view.open_bookings.length > 0 || view.waiting_payouts.count > 0 || view.open_refunds > 0 ? (
          <div className="space-y-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">Still open on this account</h3>
            {stopped ? <p className="text-xs text-muted-foreground">Nothing here is cancelled by itself. Finish each one by hand, and tell the other side.</p> : null}
            <ul className="space-y-1 text-sm">
              {view.open_bookings.map((b) => <li key={b.id}><a className="inline-flex min-h-11 items-center font-semibold text-orange-text underline" href={`/bookings/detail/?id=${b.id}`}>Booking from {day(b.at)}, as the {b.side}</a></li>)}
              {view.open_refunds > 0 ? <li>{countOf(view.open_refunds, 'refund')} not finished</li> : null}
              {view.waiting_payouts.count > 0 ? <li>{countOf(view.waiting_payouts.count, 'payout')} waiting, {formatNairaFromKobo(view.waiting_payouts.amount_minor)}</li> : null}
              {view.open_bookings.length + view.open_refunds + view.waiting_payouts.count === 0 ? <li className="text-muted-foreground">Nothing.</li> : null}
            </ul>
            {stopped && view.can_ban && view.waiting_payouts.count > 0 ? (
              <div className="space-y-2 rounded-2xl border border-border/60 p-3">
                <p className="text-sm text-foreground">{view.payouts_open ? 'Payouts may go through the usual steps.' : 'Payouts wait while the account is stopped.'}</p>
                <Input label="Why?" hint="At least 5 characters." value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
                <Button variant="secondary" disabled={note.trim().length < 5} onClick={() => void send('admin_account_payouts', { p_user_id: userId, p_open: !view.payouts_open, p_note: note.trim() }, view.payouts_open ? 'Payouts wait again.' : 'Payouts may go.')}>{view.payouts_open ? 'Make payouts wait' : 'Let payouts go'}</Button>
              </div>
            ) : null}
          </div>
        ) : null}

        <TrustPersonLines userId={userId} />
        <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold text-foreground">History ({view.history.length})</summary>
          <Timeline empty="Nothing was done on this account." items={view.history.map((h) => ({
            key: h.id, title: `${ACTION_WORDS[h.action] ?? h.action}${h.features.length > 0 ? `: ${featureNames(h.features)}` : ''}`, meta: `${day(h.at)} · by ${h.by}`,
            detail: [ALL_REASONS[h.reason] ?? h.reason, h.until ? `until ${day(h.until)}` : null, h.note || null, h.link || null].filter(Boolean).join(' · '),
            tone: h.action === 'ban' ? 'danger' as const : h.action === 'restore' || h.action === 'appeal_overturned' || h.action === 'unrestrict' ? 'success' as const : 'neutral' as const,
          }))} />
        </details>
      </div>
    </Panel>
  );
}
