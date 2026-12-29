'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { featureName, featureSwitchesSchema, type FeatureSwitch } from '../lib/phase14';
import { budgetWords, plugReportSchema, type PlugBudget } from '../lib/plug-admin';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, Notice, StatusBadge } from './admin-ui';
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

/** The two Plug switches and the running budget, above the Plug settings. Each change is confirmed with a reason. */
export function PlugSwitches() {
  const [rows, setRows] = useState<FeatureSwitch[]>([]);
  const [budget, setBudget] = useState<PlugBudget | null>(null);
  const [asking, setAsking] = useState<FeatureSwitch | null>(null);
  const [reason, setReason] = useState('');
  const [short, setShort] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return;
    const [switches, report] = await Promise.all([adminRpc(client, 'admin_get_feature_switches'), adminRpc(client, 'admin_plug_report')]);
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
    setNotice(res.error ? 'That switch could not be changed.' : `${featureName(row.key)} is now ${row.enabled ? 'off' : 'on'}.`);
    await load();
  }

  return (
    <div className="mb-3 space-y-2">
      {notice ? <Notice>{notice}</Notice> : null}
      {budget ? <BudgetNote budget={budget} /> : null}
      {rows.map((row) => (
        <div key={row.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
          <span className="text-sm font-semibold">{featureName(row.key)}</span>
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={row.enabled ? 'active' : 'off'}>{row.enabled ? 'On' : 'Off'}</StatusBadge>
            <Gate rpc="admin_set_feature_switch">
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => setAsking(row)}>{row.enabled ? 'Turn off' : 'Turn on'}</Button>
            </Gate>
          </span>
        </div>
      ))}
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
