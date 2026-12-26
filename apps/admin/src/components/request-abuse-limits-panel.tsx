'use client';

import { Gate } from './gate';
import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';

type AbuseLimits = {
  perHour?: number;
  perDay?: number;
};

export function RequestAbuseLimitsPanel({ locked }: { locked: boolean }) {
  const [perHour, setPerHour] = useState('10');
  const [perDay, setPerDay] = useState('30');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const client = adminBrowserClient();
    if (!client) return;
    void adminRpc<AbuseLimits>(client, 'get_request_abuse_limits').then(({ data }) => {
      if (!data) return;
      setPerHour(String(data.perHour ?? 10));
      setPerDay(String(data.perDay ?? 30));
    });
  }, []);

  async function save() {
    const client = adminBrowserClient();
    if (!client) return;
    const hour = Number.parseInt(perHour, 10);
    const day = Number.parseInt(perDay, 10);
    if (!Number.isFinite(hour) || hour < 1 || hour > 200) {
      setNotice('Per hour must be between 1 and 200.');
      return;
    }
    if (!Number.isFinite(day) || day < 1 || day > 1000) {
      setNotice('Per day must be between 1 and 1000.');
      return;
    }
    if (day < hour) {
      setNotice('Per day must be at least as high as per hour.');
      return;
    }
    setBusy(true);
    setNotice(null);
    const { data, error } = await adminRpc<AbuseLimits>(client, 'set_request_abuse_limits', {
      p_per_hour: hour,
      p_per_day: day,
    });
    setBusy(false);
    if (error || !data) {
      setNotice('Could not save request abuse limits.');
      return;
    }
    setPerHour(String(data.perHour ?? hour));
    setPerDay(String(data.perDay ?? day));
    setNotice('Saved and audited request abuse limits.');
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold">Request abuse limits</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Cap how many asks one buyer can create from the app or WhatsApp. These sit above plan
          entitlements. Change them here without a deploy.
        </p>
      </div>

      <Input
        label="Asks per hour (1–200)"
        type="number"
        min={1}
        max={200}
        value={perHour}
        disabled={locked || busy}
        onChange={(event) => setPerHour(event.target.value)}
      />

      <Input
        label="Asks per day (1–1000)"
        type="number"
        min={1}
        max={1000}
        value={perDay}
        disabled={locked || busy}
        onChange={(event) => setPerDay(event.target.value)}
      />

      {notice ? <p className="text-sm font-medium text-foreground">{notice}</p> : null}

      <Gate rpc="set_request_abuse_limits"><Button className="min-h-11" disabled={locked || busy} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save abuse limits'}
      </Button></Gate>
    </section>
  );
}
