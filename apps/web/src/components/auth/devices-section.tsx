'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { accountSecurity, securityMessage } from '../../lib/auth/account-security';

type Device = { id: string; browser: string; os: string; last_used_at: string };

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
    <section className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm">
      <h2 className="text-sm font-bold text-foreground">Devices</h2>
      <p className="text-sm text-muted-foreground">Remembered devices skip the second step for 30 days. Removing one signs it out.</p>
      {devices && devices.length === 0 ? <p className="text-sm text-foreground">No remembered devices.</p> : null}
      <ul className="space-y-2">
        {(devices ?? []).map((device) => (
          <li key={device.id} className="flex items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm text-foreground">
            <span>
              {device.browser} on {device.os}. Last used {new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium' }).format(new Date(device.last_used_at))}.
            </span>
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => void remove(device.id)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {devices && devices.length > 0 ? (
        <Button type="button" variant="ghost" className="min-h-11" onClick={() => void remove('')}>
          Remove all
        </Button>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-foreground">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
