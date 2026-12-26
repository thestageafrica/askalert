'use client';

import { Gate } from './gate';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { changedText, modeErrorText } from '../lib/agent-modes';
import { adminRpc } from '../lib/admin-rpc';
import { reasonOk, serviceSwitchesSchema, switchLabel, type ServiceSwitch } from '../lib/service-switches';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

/** Per-category and per-service switches: state, last change, who, and the reason. Super admins only. */
export function ServiceSwitchesPanel() {
  const [rows, setRows] = useState<ServiceSwitch[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_get_service_switches');
    if (res.error) return setNotice(modeErrorText(res.error.message));
    const parsed = serviceSwitchesSchema.safeParse(res.data);
    if (!parsed.success) return setNotice('Could not read the switches.');
    setRows(parsed.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(row: ServiceSwitch) {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    setBusy(true);
    const res = await adminRpc(client, 'admin_set_service_switch', {
      p_category: row.category_slug,
      p_service: row.service_slug,
      p_enabled: !row.enabled,
      p_reason: reason.trim(),
    });
    setBusy(false);
    if (res.error) return setNotice(modeErrorText(res.error.message));
    setOpening(null);
    setReason('');
    setNotice(`${switchLabel(row)} is now ${row.enabled ? 'off' : 'on'}.`);
    await load();
  }

  if (!rows) return notice ? <Notice tone="warning">{notice}</Notice> : <LoadingRows rows={2} label="Loading the switches" />;

  return (
    <div className="space-y-6">
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {rows.map((row) => {
        const key = `${row.category_slug}/${row.service_slug}`;
        const action = row.enabled ? 'Turn off' : 'Turn on';
        return (
          <Panel
            key={key}
            id={key}
            title={switchLabel(row)}
            actions={<StatusBadge tone={row.enabled ? 'warning' : 'neutral'}>{row.enabled ? 'On' : 'Off'}</StatusBadge>}
          >
            <p className="text-sm text-muted-foreground">{changedText(row)}</p>
            {row.reason ? <p className="text-sm text-muted-foreground">Reason: {row.reason}</p> : null}
            <div className="mt-3 max-w-md space-y-3">
              {opening === key ? (
                <>
                  <Input label="Reason (no names or contact details)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    <Gate rpc="admin_set_service_switch"><Button type="button" className="min-h-11" disabled={busy || !reasonOk(reason)} onClick={() => void save(row)}>
                      {action} now
                    </Button></Gate>
                    <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setOpening(null)}>
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => {
                    setOpening(key);
                    setReason('');
                    setNotice(null);
                  }}
                >
                  {action}…
                </Button>
              )}
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
