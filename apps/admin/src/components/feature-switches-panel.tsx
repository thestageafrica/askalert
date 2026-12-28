'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { featureName, featureSwitchesSchema, type FeatureSwitch } from '../lib/phase14';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';
import { Gate } from './gate';

/** Features built switched off. Only a super admin changes one, with a reason. */
export function FeatureSwitchesPanel() {
  const [rows, setRows] = useState<FeatureSwitch[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_get_feature_switches');
    const parsed = featureSwitchesSchema.safeParse(res.data);
    if (res.error || !parsed.success) return setNotice('Could not read the switches.');
    setRows(parsed.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(row: FeatureSwitch) {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_set_feature_switch', { p_key: row.key, p_enabled: !row.enabled, p_reason: reason.trim() });
    if (res.error) return setNotice('That switch could not be changed.');
    setReason('');
    setNotice(`${featureName(row.key)} is now ${row.enabled ? 'off' : 'on'}.`);
    await load();
  }

  return (
    <Panel title="Features" description="Write a reason, then press Turn on or Turn off. Every change is audited.">
      <div className="space-y-3">
        <Input label="Reason" hint="At least 5 characters." value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {rows === null ? (
          <LoadingRows rows={3} label="Loading features" />
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
                <span className="text-sm font-semibold">{featureName(row.key)}</span>
                <span className="flex items-center gap-2">
                  <StatusBadge status={row.enabled ? 'active' : 'off'}>{row.enabled ? 'On' : 'Off'}</StatusBadge>
                  <Gate rpc="admin_set_feature_switch">
                    <Button type="button" variant="secondary" className="min-h-11" disabled={reason.trim().length < 5} onClick={() => void save(row)}>
                      {row.enabled ? 'Turn off' : 'Turn on'}
                    </Button>
                  </Gate>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
