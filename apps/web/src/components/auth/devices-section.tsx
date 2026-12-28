'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { accountSecurity, securityMessage } from '../../lib/auth/account-security';
import { SecurityCard } from './security-card';

export type Device = { id: string; browser: string; os: string; last_used_at: string };

export function DeviceList({ devices, onRemove }: { devices: Device[]; onRemove: (id: string) => void }) {
  return (
    <ul className="space-y-2">
      {devices.map((device) => (
        <li key={device.id} className="flex items-center justify-between gap-2 rounded-xl border border-border p-3">
          <span className="min-w-0 text-sm text-foreground">
            <span className="block font-semibold">{device.browser} on {device.os}</span>
            <span className="block text-xs text-muted-foreground">Last used {new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium' }).format(new Date(device.last_used_at))}</span>
          </span>
          <Button type="button" variant="ghost" className="min-h-11" aria-label={`Remove ${device.browser} on ${device.os}`} onClick={() => onRemove(device.id)}>
            Remove
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function DevicesSection() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const reply = await accountSecurity('devices');
    setDevices(reply.ok ? ((reply.devices as Device[] | undefined) ?? []) : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (id: string) => {
    setNotice(null);
    const reply = await accountSecurity('forget_device', { id });
    if (!reply.ok) setNotice(securityMessage(reply.code));
    await load();
  };

  return (
    <SecurityCard
      title="Trusted devices"
      description="Remembered devices skip the second step for 30 days. Removing one signs it out."
      status={devices ? { text: `${devices.length} remembered`, tone: 'neutral' } : undefined}
      loading={devices === null}
      skeleton="h-16"
      notice={notice}
      actions={
        devices && devices.length > 0 ? (
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => void remove('')}>
            Remove all
          </Button>
        ) : null
      }
    >
      {devices && devices.length === 0 ? <p className="text-sm text-foreground">No remembered devices.</p> : null}
      <DeviceList devices={devices ?? []} onRemove={(id) => void remove(id)} />
    </SecurityCard>
  );
}
