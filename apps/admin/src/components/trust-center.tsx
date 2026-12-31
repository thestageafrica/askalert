'use client';

import { Select } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { SEVERITY, actionLine, centerSchema, evidenceLine, type Center, type Severity } from '../lib/trust';
import { EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, StatGrid, StatTile, StatusBadge } from './admin-ui';
import { SectionTabs } from './section-tabs';
import { TrustFlag } from './trust-flag';
import { TrustSettings } from './trust-settings';

const time = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });

export function TrustQueue({ data, onOpen }: { data?: Center; onOpen: (id: string, enforce: boolean) => void }) {
  const [status, setStatus] = useState<'open' | 'done'>('open');
  const [severity, setSeverity] = useState<'all' | Severity>('all');
  const [rule, setRule] = useState('');
  const [view, setView] = useState<Center | null | undefined>(data);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const parsed = centerSchema.safeParse(client ? (await adminRpc(client, 'admin_trust_center', { p_severity: severity === 'all' ? null : severity, p_status: status, p_rule: rule || null })).data : null);
    setView(parsed.success ? parsed.data : null);
  }, [severity, status, rule]);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  if (view === undefined) return <LoadingRows rows={5} />;
  if (view === null) return <ErrorState message="The Trust center did not load." onRetry={() => void load()} />;
  return (
    <div className="space-y-4">
      {!view.on ? <Notice tone="info">Trust signals are off, so nothing is collected. Turn them on under Settings, Features.</Notice>
        : !view.enforce ? <Notice tone="warning">Watching only: flags are recorded and ranked, and nothing is blocked. Each row says what would have happened.</Notice> : null}
      <StatGrid>
        {(['critical', 'high', 'medium', 'low'] as const).map((s) => <StatTile key={s} label={SEVERITY[s].label} value={view.counts[s]} tone={view.counts[s] > 0 ? SEVERITY[s].tone : 'neutral'} />)}
      </StatGrid>
      <FilterChips label="Status" value={status} onChange={setStatus} options={[{ value: 'open', label: 'Open' }, { value: 'done', label: 'Decided' }]} />
      <div className="grid grid-cols-2 gap-2">
        <Select label="Severity" value={severity} options={[{ value: 'all', label: 'All' }, ...(['critical', 'high', 'medium', 'low'] as const).map((value) => ({ value, label: SEVERITY[value].label }))]} onChange={(event) => setSeverity(event.target.value as 'all' | Severity)} />
        <Select label="Rule" value={rule} options={[{ value: '', label: 'All rules' }, ...view.rules.map((r) => ({ value: r.key, label: r.name }))]} onChange={(event) => setRule(event.target.value)} />
      </div>
      {view.rows.length === 0 ? <EmptyState title={status === 'open' ? 'No open flags' : 'Nothing decided yet'} description="" /> : (
        <ul className="space-y-2">
          {view.rows.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => onOpen(row.id, view.enforce)} className="flex min-h-11 w-full items-start gap-3 rounded-2xl border border-border/60 bg-card p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                <StatusBadge tone={SEVERITY[row.severity].tone}>{SEVERITY[row.severity].label}</StatusBadge>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-bold text-foreground">{row.title}</span>
                  <span className="block break-words text-xs text-muted-foreground">{evidenceLine(row)} · {time(row.at)}</span>
                  <span className="block break-words text-xs text-foreground">{actionLine(row, view.enforce)}</span>
                </span>
                <span aria-hidden className="self-center text-lg text-muted-foreground">›</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function TrustCenter() {
  const [open, setOpen] = useState<{ id: string; enforce: boolean } | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('flag');
    if (id) setOpen({ id, enforce: true });
  }, []);
  const show = (next: { id: string; enforce: boolean } | null) => {
    window.history.replaceState(null, '', next ? `/trust/?flag=${next.id}` : '/trust/');
    setOpen(next);
    window.scrollTo(0, 0);
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Trust center" description="Signs that accounts belong together or that someone misuses AskAlert. A network alone never decides anything: phone networks and family phones are shared." />
      {open ? <TrustFlag id={open.id} enforce={open.enforce} onClose={() => show(null)} /> : (
        <SectionTabs label="Trust sections" sections={[
          { id: 'flags', label: 'Flags', content: <TrustQueue onOpen={(id, enforce) => show({ id, enforce })} /> },
          { id: 'settings', label: 'Trust settings', finds: ['rules', 'thresholds', 'marked safe', 'how long'], content: <TrustSettings /> },
        ]} />
      )}
    </div>
  );
}
