'use client';

import { countOf } from '@askalert/core';
import { Button, ImageViewer } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { ACTION_WORDS, ALL_REASONS, ANSWERS, appealsSchema, day, featureNames, run, type Appeal, type Appeals } from '../lib/account-actions';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { adminBrowserClient } from '../lib/supabase-browser';
import { AccountModePanel } from './account-mode-panel';
import { ConfirmDialog, EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, StatusBadge } from './admin-ui';
import { RecordPeople } from './record-code';
import { SettingsGroup } from './usage-settings-panel';

function Photos({ paths }: { paths: readonly string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (paths.length === 0) return null;
  const load = async (path: string) => {
    const { data } = (await adminBrowserClient()?.storage.from('appeal-photos').createSignedUrl(path, 600)) ?? { data: null };
    return data?.signedUrl ?? null;
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {paths.map((path, i) => <Button key={path} variant="secondary" onClick={() => setOpen(path)}>Photo {i + 1}</Button>)}
      </div>
      {open ? <ImageViewer startId={open} onClose={() => setOpen(null)} images={paths.map((path, i) => ({ id: path, alt: `Photo ${i + 1} of the appeal`, status: 'Sent with the appeal', load: () => load(path) }))} /> : null}
    </>
  );
}

export function AppealCard({ row, canDecide, canOverturnBan, onDecide }: { row: Appeal; canDecide: boolean; canOverturnBan: boolean; onDecide: (overturn: boolean, answer: string) => Promise<string | null> }) {
  const [side, setSide] = useState<'overturn' | 'uphold' | null>(null);
  const [answer, setAnswer] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = canDecide && (row.action !== 'ban' || canOverturnBan);
  const pick = (next: 'overturn' | 'uphold') => { setSide(next); setAnswer(Object.values(ANSWERS[next])[0]!); setProblem(null); };
  return (
    <li className="space-y-3 rounded-2xl border border-border/60 bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-foreground"><RecordPeople id={row.user_id} /> <a className="ml-1 inline-flex min-h-11 items-center text-orange-text underline underline-offset-2" href={`/users/detail/?id=${row.user_id}`}>Open the account</a></p>
        <StatusBadge tone={row.action === 'ban' ? 'danger' : 'warning'}>{ACTION_WORDS[row.action] ?? row.action}</StatusBadge>
      </div>
      <p className="text-xs text-muted-foreground">
        {ALL_REASONS[row.reason] ?? row.reason}{row.features.length > 0 ? ` · ${featureNames(row.features)}` : ''} · {day(row.actioned_at)}{row.until ? ` to ${day(row.until)}` : ''} · {row.earlier === 0 ? 'no earlier action' : `${countOf(row.earlier, 'earlier action')}`}
      </p>
      {row.note ? <p className="text-xs text-muted-foreground">Staff note: {row.note}</p> : null}
      <blockquote className="whitespace-pre-line rounded-xl bg-card-muted p-3 text-sm text-foreground">{row.body}</blockquote>
      <Photos paths={row.photos} />
      <p className="text-xs text-muted-foreground">Sent {day(row.sent_at)}{row.decided_at ? ` · ${row.status === 'overturned' ? 'Overturned' : row.status === 'upheld' ? 'Upheld' : 'Closed'} ${day(row.decided_at)} by ${row.by ?? 'staff'}` : ''}</p>
      {row.answer ? <p className="text-sm text-foreground">Our answer: {row.answer}</p> : null}
      {row.status === 'open' ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled={!mine} aria-pressed={side === 'uphold'} onClick={() => pick('uphold')}>Uphold</Button>
            <Button variant="secondary" disabled={!mine} aria-pressed={side === 'overturn'} onClick={() => pick('overturn')}>Overturn</Button>
          </div>
          {!mine ? <p className="text-xs text-muted-foreground">{canDecide ? 'Only a super admin answers an appeal about a ban.' : 'Support and super admins answer appeals.'}</p> : null}
          {side ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">{Object.entries(ANSWERS[side]).map(([name, words]) => <Button key={name} variant="ghost" onClick={() => setAnswer(words)}>{name}</Button>)}</div>
              <label className="block text-xs font-semibold text-muted-foreground">
                The person reads this
                <textarea rows={4} maxLength={500} value={answer} onChange={(event) => setAnswer(event.target.value)} className="mt-1 w-full rounded-2xl border border-border bg-card p-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
              </label>
              {problem ? <Notice tone="danger">{problem}</Notice> : null}
              <Button disabled={busy || answer.trim().length < 10} onClick={() => setSure(true)}>{side === 'overturn' ? 'Overturn and tell them' : 'Uphold and tell them'}</Button>
              <ConfirmDialog open={sure} busy={busy} danger={side === 'uphold'} title={side === 'overturn' ? 'Give access back?' : 'Keep the decision?'} description="They get your answer in the app and by email. This cannot be changed after." confirmLabel="Send answer" onCancel={() => setSure(false)}
                onConfirm={async () => { setBusy(true); const said = await onDecide(side === 'overturn', answer.trim()); setBusy(false); setSure(false); setProblem(said); }} />
            </div>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

export function AppealsView({ data }: { data?: Appeals }) {
  const { role } = useAdminStore();
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [list, setList] = useState<Appeals | null | undefined>(data);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setList(null);
    const parsed = appealsSchema.safeParse((await adminRpc(client, 'admin_appeals', { p_status: tab })).data);
    setList(parsed.success ? parsed.data : null);
  }, [tab]);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  return (
    <div className="space-y-4">
      <PageHeader title="Appeals" description="People who ask us to look again at a restriction, a suspension or a ban. One open appeal for each case." />
      <FilterChips label="Show" value={tab} onChange={(next) => { setList(undefined); setTab(next); }} options={[{ value: 'open', label: `Open${list ? ` ${list.open}` : ''}` }, { value: 'done', label: 'Answered' }]} />
      {list === undefined ? <LoadingRows rows={3} /> : list === null ? <ErrorState message="The appeals did not load." onRetry={() => void load()} />
        : list.rows.length === 0 ? <EmptyState title={tab === 'open' ? 'No open appeals' : 'Nothing answered yet'} description={tab === 'open' ? 'New ones show here and in Notifications.' : ''} />
        : (
          <ul className="space-y-3">
            {list.rows.map((row) => <AppealCard key={row.id} row={row} canDecide={list.can_decide} canOverturnBan={list.can_overturn_ban} onDecide={async (overturn, answer) => {
              const client = adminBrowserClient();
              const said = client ? await run(client, 'admin_decide_appeal', { p_appeal: row.id, p_overturn: overturn, p_answer: answer }) : 'You are not signed in.';
              if (!said) await load();
              return said;
            }} />)}
          </ul>
        )}
      <AccountModePanel />
      {role === 'super_admin' ? <SettingsGroup group="accounts" /> : null}
    </div>
  );
}
