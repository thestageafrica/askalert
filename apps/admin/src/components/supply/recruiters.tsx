'use client';

import { useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import { useAdminStore } from '../../lib/admin-store';
import { enterCode } from '../../lib/authenticator-code';
import { nairaToKobo } from '../../lib/club';
import { formatNairaFromKobo as money } from '../../lib/format-naira';
import { can } from '../../lib/permissions';
import { CANCEL_NAMES, FLAG_NAMES, REWARD_STATUS, WAIT_NAMES, booksCsv, booksSchema, rewardProblem, rewardsSchema, setupSchema, type RewardRow } from '../../lib/recruiters';
import { supplyProblem } from '../../lib/supply';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { ConfirmDialog, DataTable, FilterChips, Notice, Panel, StatGrid, StatTile, StatusBadge, type Column } from '../admin-ui';
import { Gate } from '../gate';
import { Loaded, ReasonBox, day, usePlaces, useSupplyRead } from './parts';

type Box = { kind: 'approve' | 'paid' | 'send_back' | 'clear' | 'flag' | 'cancel' | 'stop'; row: RewardRow };
type State = 'to_do' | 'open' | 'paid' | 'cancelled';

async function call(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { data: null, error: 'Sign in required.' };
  const { data, error } = await adminRpc(client, fn, args);
  return { data, error: error ? (rewardProblem(error.message) ?? supplyProblem(error.message)) : null };
}

/** One field and one button: an authenticator code, or the reference of a transfer made at the bank. */
function FieldBox({ title, text, field, label, digits = false, onSend, onClose }: {
  title: string; text: string; field: string; label: string; digits?: boolean; onSend: (value: string) => Promise<string | null>; onClose: () => void;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    const error = await onSend(value.trim());
    setBusy(false);
    if (error) setProblem(error);
    else onClose();
  };
  return (
    <ConfirmDialog open title={title} description={text} confirmLabel={label} busy={busy} onConfirm={() => void send()} onCancel={onClose}>
      <div className="space-y-3">
        <Input label={field} value={value} maxLength={digits ? 6 : 60} inputMode={digits ? 'numeric' : undefined} autoComplete={digits ? 'one-time-code' : 'off'}
          onChange={(event) => setValue(digits ? event.target.value.replace(/\D/g, '') : event.target.value)} />
        {problem ? <Notice tone="warning">{problem}</Notice> : null}
      </div>
    </ConfirmDialog>
  );
}

const REVIEW = {
  clear: { title: 'Nothing wrong here?', text: 'The reward carries on. It can be paid when the warranty time has passed.', label: 'Clear the flags' },
  flag: { title: 'Flag this reward?', text: 'It cannot be paid until someone clears the flag or cancels it.', label: 'Flag it' },
  cancel: { title: 'Cancel this reward?', text: 'It is never paid. The recruiter is told that it was cancelled, not why you decided.', label: 'Cancel the reward' },
} as const;

export function Recruiters() {
  const { role } = useAdminStore();
  const [state, setState] = useState<State>('to_do');
  const [turn, setTurn] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [told, setTold] = useState<string | null>(null);
  const data = useSupplyRead(rewardsSchema, 'admin_recruiter_rewards', { p_state: state }, turn);
  const again = () => setTurn((n) => n + 1);
  const pay = async (row: RewardRow, step: 'ask' | 'approve' | 'send_back' | 'paid', note?: string) => {
    const { data: out, error } = await call('admin_recruiter_pay', { p_id: row.id, p_step: step, p_note: note ?? null });
    again();
    if (error) return error;
    if ((out as { code?: string } | null)?.code === 'ask_again') setTold('The bank account changed, or the request was too old. Someone has to ask for this payment again.');
    else setTold({ ask: 'Another person can approve it now.', approve: 'Approved. Make the transfer, then record it here.', send_back: 'Sent back.', paid: 'Recorded. The recruiter was told.' }[step]);
    return null;
  };
  const review = async (row: RewardRow, decision: 'clear' | 'flag' | 'cancel', reason: string) => {
    const { error } = await call('admin_recruiter_review', { p_id: row.id, p_decision: decision, p_reason: reason });
    again();
    return error;
  };
  const actions = (r: RewardRow) => {
    if (r.status === 'paid' || r.status === 'cancelled') return null;
    const open = (kind: Box['kind']) => () => setBox({ kind, row: r });
    return (
      <span className="flex flex-wrap items-center gap-2">
        {['ready', 'asked', 'approved'].includes(r.status) ? (
          <Gate rpc="admin_recruiter_pay">
            {r.status === 'ready' ? <Button type="button" onClick={() => void pay(r, 'ask').then((error) => error && setTold(error))}>Ask to pay</Button> : null}
            {r.status === 'asked' && !r.asked_by_me ? <Button type="button" onClick={open('approve')}>Approve</Button> : null}
            {r.status === 'asked' && r.asked_by_me ? <span className="text-xs">You asked. Another person approves.</span> : null}
            {r.status === 'approved' ? <Button type="button" onClick={open('paid')}>Record payment</Button> : null}
            {r.status !== 'ready' ? <Button type="button" variant="ghost" onClick={open('send_back')}>Send back</Button> : null}
          </Gate>
        ) : null}
        {can(role, 'admin_recruiter_review') ? (
          <>
            {r.flags.length > 0 ? <Button type="button" variant="secondary" onClick={open('clear')}>Clear flags</Button> : <Button type="button" variant="ghost" onClick={open('flag')}>Flag</Button>}
            <Button type="button" variant="ghost" onClick={open('cancel')}>Cancel</Button>
          </>
        ) : null}
        {can(role, 'admin_stop_recruiter') && !r.stopped ? <Button type="button" variant="ghost" onClick={open('stop')}>Stop recruiter</Button> : null}
      </span>
    );
  };
  const columns: Column<RewardRow>[] = [
    { key: 'ref', header: 'Reward', primary: true, cell: (r) => <span>{r.ref}<span className="block text-xs font-normal text-muted-foreground">{`Recruiter ${r.recruiter ?? r.recruiter_id.slice(0, 8)}${r.stopped ? ', stopped' : ''}`}</span></span> },
    { key: 'state', header: 'State', cell: (r) => (
      <span className="flex flex-wrap gap-1.5">
        <StatusBadge tone={r.status === 'paid' ? 'success' : r.status === 'cancelled' ? 'neutral' : 'info'}>{REWARD_STATUS[r.status]}</StatusBadge>
        {r.wait ? <StatusBadge tone="warning">{WAIT_NAMES[r.wait] ?? r.wait}</StatusBadge> : null}
        {r.flags.map((f) => <StatusBadge key={f} tone="danger">{FLAG_NAMES[f] ?? f}</StatusBadge>)}
        {r.cancel_reason ? <span className="text-xs">{CANCEL_NAMES[r.cancel_reason] ?? r.cancel_reason}</span> : null}
      </span>
    ) },
    { key: 'gross', header: 'Amount', align: 'right', cell: (r) => (r.gross_minor === 0 ? 'Not set yet' : <span className="tabular-nums">{money(r.gross_minor)}{r.tax_minor > 0 ? <span className="block text-xs text-muted-foreground">{`${money(r.tax_minor)} tax, pay ${money(r.net_minor)}`}</span> : null}</span>) },
    { key: 'bank', header: 'Pay to', cell: (r) => (r.paid_reference ? `${r.paid_reference}, ${day(r.paid_at)}` : r.bank ? <span className="text-xs">{`${r.bank.name}, ${r.bank.bank}, ending ${r.bank.last4}`}{r.bank.paused ? ' (changed lately, paused)' : ''}</span> : <span className="text-xs text-muted-foreground">{can(role, 'admin_recruiter_pay') ? 'No bank account yet' : 'For finance'}</span>) },
    { key: 'act', header: 'Actions', cell: actions },
  ];
  const close = () => setBox(null);
  return (
    <div className="space-y-5">
      <Panel title="Rewards" description="One reward for each vendor a recruiter brings. It is paid by hand, after the warranty time of the first job, by two people.">
        <div className="space-y-4">
          <FilterChips label="Show" value={state} onChange={(v) => setState(v as State)} options={[{ value: 'to_do', label: 'To do' }, { value: 'open', label: 'Waiting' }, { value: 'paid', label: 'Paid' }, { value: 'cancelled', label: 'Cancelled' }]} />
          {told ? <Notice>{told}</Notice> : null}
          <Loaded data={data}>{(d) => (
            <>
              {!d.on ? <Notice>Recruiter rewards are off. They need approved terms, an amount and a budget first.</Notice> : !d.open ? <Notice tone="warning">The programme has stopped by itself: the budget is used. Raise it in Usage costs and limits, Recruiter rewards.</Notice> : null}
              <StatGrid>
                <StatTile label="Recruiters" value={d.recruiters} />
                <StatTile label="Rewards so far" value={money(d.spent_minor)} hint="Paid and not yet paid" />
                <StatTile label="Budget" value={money(d.budget_minor)} />
              </StatGrid>
              {d.rows.length === 0 ? <Notice>Nothing here.</Notice> : <DataTable caption="Recruiter rewards" columns={columns} rows={d.rows} rowKey={(r) => r.id} />}
            </>
          )}</Loaded>
        </div>
      </Panel>
      {can(role, 'admin_recruiter_pay') ? <Books /> : null}
      <Setup />
      {box?.kind === 'approve' ? (
        <FieldBox title={`Approve ${money(box.row.net_minor)}?`} text={`${box.row.ref}, to the account ending ${box.row.bank?.last4 ?? '----'}. Enter the code your authenticator app shows now.`} field="Authenticator code" label="Approve" digits onClose={close}
          onSend={async (code) => ((await enterCode(code)) ? pay(box.row, 'approve') : 'That authenticator code did not work. Enter the current one.')} />
      ) : null}
      {box?.kind === 'paid' ? <FieldBox title={`Did you send ${money(box.row.net_minor)}?`} text="Record it only after the bank transfer went through. AskAlert does not move the money." field="Bank reference" label="Record payment" onClose={close} onSend={(value) => pay(box.row, 'paid', value)} /> : null}
      {box?.kind === 'send_back' ? <ReasonBox title="Send this payment back?" text="Someone has to ask for it again." label="Send back" onClose={close} onSend={(reason) => pay(box.row, 'send_back', reason)} /> : null}
      {box?.kind === 'clear' || box?.kind === 'flag' || box?.kind === 'cancel' ? <ReasonBox {...REVIEW[box.kind]} danger={box.kind === 'cancel'} onClose={close} onSend={(reason) => review(box.row, box.kind as 'clear' | 'flag' | 'cancel', reason)} /> : null}
      {box?.kind === 'stop' ? (
        <ReasonBox title="Stop this recruiter?" text="Their link stops working. Rewards they already earned stay; cancel those one by one." label="Stop them" danger onClose={close}
          onSend={async (reason) => { const { error } = await call('admin_stop_recruiter', { p_user: box.row.recruiter_id, p_reason: reason }); again(); return error; }} />
      ) : null}
    </div>
  );
}

function Books() {
  const data = useSupplyRead(booksSchema, 'admin_recruiter_books');
  const save = (text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'recruiter-rewards.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Panel title="For the accountant" description="What was paid each month before tax, the withholding tax taken out, and what reached people. No names.">
      <Loaded data={data}>{(rows) => (rows.length === 0 ? <Notice>Nothing has been paid yet.</Notice> : (
        <div className="space-y-3">
          <DataTable caption="Rewards by month" rowKey={(r) => r.month} rows={rows} columns={[
            { key: 'month', header: 'Month', primary: true, cell: (r) => r.month }, { key: 'n', header: 'Rewards', align: 'right', cell: (r) => r.rewards },
            { key: 'gross', header: 'Gross', align: 'right', cell: (r) => money(r.gross_minor) }, { key: 'tax', header: 'Withholding tax', align: 'right', cell: (r) => money(r.tax_minor) }, { key: 'net', header: 'Paid', align: 'right', cell: (r) => money(r.net_minor) },
          ]} />
          <Button type="button" variant="secondary" onClick={() => save(booksCsv(rows))}>Download CSV</Button>
        </div>
      ))}</Loaded>
    </Panel>
  );
}

function Setup() {
  const places = usePlaces();
  const [turn, setTurn] = useState(0);
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [terms, setTerms] = useState('');
  const [box, setBox] = useState<'amount' | 'terms' | null>(null);
  const data = useSupplyRead(setupSchema, 'admin_recruiter_setup', {}, turn);
  const kobo = amount.trim() === '' ? null : nairaToKobo(amount);
  const done = (error: string | null) => {
    if (!error) setTurn((n) => n + 1);
    return error;
  };
  return (
    <Panel title="Amounts and terms" description="The amount for all other categories, the monthly limit, the budget and the tax are in Usage costs and limits, Recruiter rewards.">
      <Loaded data={data}>{(d) => (
        <div className="space-y-5">
          <div className="space-y-3">
            <h3 className="text-sm font-extrabold">Amount for one category</h3>
            {d.amounts.length === 0 ? <p className="text-sm text-muted-foreground">{`Every category pays ${money(d.default_minor)}.`}</p> : (
              <ul className="space-y-1 text-sm">{d.amounts.map((a) => <li key={a.category}>{`${places.categoryName(a.category)}: ${money(a.amount_minor)}`}</li>)}<li>{`All others: ${money(d.default_minor)}`}</li></ul>
            )}
            <Gate rpc="admin_save_recruiter_amount">
              <div className="grid items-end gap-3 sm:grid-cols-3">
                <Select label="Category" value={category} onChange={(event) => setCategory(event.target.value)} options={[{ value: '', label: 'Pick one' }, ...places.categories]} />
                <Input label="Naira" hint="Leave empty to use the general amount." inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                <Button type="button" disabled={!category || (amount.trim() !== '' && kobo === null)} onClick={() => setBox('amount')}>Save amount</Button>
              </div>
            </Gate>
          </div>
          <div className="space-y-3">
            <h3 className="text-sm font-extrabold">Terms a recruiter accepts</h3>
            {d.terms ? (
              <details className="rounded-xl border border-border p-3 text-sm">
                <summary className="min-h-11 cursor-pointer font-semibold">{`Version ${d.terms.version}, added ${day(d.terms.created_at)}`}</summary>
                <p className="mt-2 whitespace-pre-wrap">{d.terms.body}</p>
              </details>
            ) : <Notice>There are no terms yet, so the programme cannot be turned on. The wording to approve is in docs/LEGAL_WORDING_NEEDED.md.</Notice>}
            <Gate rpc="admin_save_recruiter_terms">
              <label className="block text-sm font-semibold">
                New version
                <textarea value={terms} rows={5} maxLength={20000} onChange={(event) => setTerms(event.target.value)} className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
              </label>
              <Button type="button" disabled={terms.trim().length < 50} onClick={() => setBox('terms')}>Save new version</Button>
            </Gate>
          </div>
          {box === 'amount' ? <ReasonBox title={kobo === null ? 'Use the general amount?' : `Pay ${money(kobo)} for this category?`} text="Rewards that are already earned keep their amount." label="Save" onClose={() => setBox(null)}
            onSend={async (reason) => done((await call('admin_save_recruiter_amount', { p_category: category, p_amount_minor: kobo, p_reason: reason })).error)} /> : null}
          {box === 'terms' ? <ReasonBox title="Save these terms?" text="Only use wording that a lawyer approved. People who join from now on accept this version." label="Save" onClose={() => setBox(null)}
            onSend={async (reason) => done((await call('admin_save_recruiter_terms', { p_body: terms, p_reason: reason })).error)} /> : null}
        </div>
      )}</Loaded>
    </Panel>
  );
}
