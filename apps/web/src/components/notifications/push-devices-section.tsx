'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  deviceResultText,
  loadPushDevices,
  removeOtherPushDevices,
  removePushDevice,
  type DeviceOutcome,
  type PushDevice,
} from '../../lib/notifications/devices';

const day = (iso: string) => new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });

export function PushDeviceList({
  devices,
  results,
  busy,
  onRemove,
  onRemoveOthers,
}: {
  devices: readonly PushDevice[];
  results: Readonly<Record<string, DeviceOutcome>>;
  busy: boolean;
  onRemove: (id: string) => void;
  onRemoveOthers: () => void;
}) {
  const hasThis = devices.some((d) => d.this_device);
  return (
    <>
      <ul className="mt-2 divide-y divide-border/60 border-t border-border/60">
        {devices.map((d) => {
          const result = results[d.id];
          return (
            <li key={d.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {d.label ?? 'Unknown device'}
                  {d.this_device ? <span className="ml-2 text-xs font-bold text-muted-foreground">This device</span> : null}
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  {d.origin ?? 'Unknown site'} · {d.last_success_at ? `Last delivered ${day(d.last_success_at)}` : 'Nothing delivered yet'}
                </p>
                {result ? <p className="text-xs font-semibold text-foreground">{deviceResultText(result)}</p> : null}
              </div>
              <Button type="button" variant="secondary" className="min-h-11 shrink-0" disabled={busy} onClick={() => onRemove(d.id)}>
                Remove
              </Button>
            </li>
          );
        })}
      </ul>
      {hasThis && devices.length > 1 ? (
        <Button type="button" variant="secondary" className="mt-2 min-h-11 w-full" disabled={busy} onClick={onRemoveOthers}>
          Remove all other devices
        </Button>
      ) : null}
    </>
  );
}

/** "Your devices": the registrations of this account, the same in buyer and vendor mode. `version` reloads it. */
export function PushDevicesSection({ version, results }: { version: number; results: Readonly<Record<string, DeviceOutcome>> }) {
  const [devices, setDevices] = useState<PushDevice[] | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'busy' | 'failed'>('loading');

  const load = useCallback(async () => {
    const client = authClient();
    const list = client ? await loadPushDevices(client) : null;
    // A row removed by the last test stays listed, with its result, until the page is reloaded.
    setDevices((before) => (list ? [...list, ...(before ?? []).filter((d) => results[d.id] === 'removed' && !list.some((l) => l.id === d.id))] : null));
    setState(list ? 'ready' : 'failed');
  }, [results]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const remove = (action: (client: NonNullable<ReturnType<typeof authClient>>) => Promise<boolean>, gone: (d: PushDevice) => boolean) => {
    const client = authClient();
    if (!client) return;
    setState('busy');
    void action(client).then(async (ok) => {
      if (ok) setDevices((before) => before?.filter((d) => !gone(d)) ?? null);
      await load();
      if (!ok) setState('failed');
    });
  };

  return (
    <section aria-label="Your devices" className="rounded-[1.5rem] border border-border/60 bg-card p-4">
      <h2 className="text-sm font-bold text-foreground">Your devices</h2>
      <p className="text-xs text-muted-foreground">
        Browsers that get push for your account. A removed one comes back if you open AskAlert on it again with push allowed.
      </p>
      <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
        {state === 'loading' ? 'Loading your devices…' : null}
        {state === 'failed' ? <span className="text-danger">Could not load or change your devices. Try again.</span> : null}
        {state === 'ready' && devices?.length === 0 ? 'No device is registered for push.' : null}
      </p>
      {devices?.length ? (
        <PushDeviceList
          devices={devices}
          results={results}
          busy={state === 'busy'}
          onRemove={(id) => remove((client) => removePushDevice(client, id), (d) => d.id === id)}
          onRemoveOthers={() => remove(removeOtherPushDevices, (d) => !d.this_device)}
        />
      ) : null}
    </section>
  );
}
