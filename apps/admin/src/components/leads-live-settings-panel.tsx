'use client';

import { Gate } from './gate';
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';

type LeadsLiveState = {
  enabled?: boolean;
};

export function LeadsLiveSettingsPanel({ locked }: { locked: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const client = adminBrowserClient();
    if (!client) return;
    void adminRpc<LeadsLiveState>(client, 'admin_get_leads_live').then(({ data }) => {
      if (!data) return;
      setEnabled(Boolean(data.enabled));
    });
  }, []);

  async function save(next: boolean) {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    setNotice(null);
    const { data, error } = await adminRpc<LeadsLiveState>(client, 'admin_set_leads_live', {
      p_enabled: next,
    });
    setBusy(false);
    if (error || !data) {
      setNotice('Could not save the WhatsApp leads live setting.');
      return;
    }
    setEnabled(Boolean(data.enabled));
    setNotice(
      data.enabled
        ? 'WhatsApp lead alerts are live. In-app leads always send.'
        : 'WhatsApp lead alerts are paused. In-app leads still land.',
    );
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold">Vendor lead WhatsApp live</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Turns WhatsApp lead cards and templates on or off. In-app leads always reach vendors.
          Changes are audited.
        </p>
      </div>

      <p className="text-sm font-medium text-foreground">
        Status: {enabled ? 'WhatsApp live' : 'WhatsApp gated'}
      </p>

      {notice ? <p className="text-sm font-medium text-foreground">{notice}</p> : null}

      <div className="flex flex-wrap gap-3">
        <Gate rpc="admin_set_leads_live"><Button
          className="min-h-11"
          disabled={locked || busy || enabled}
          onClick={() => void save(true)}
        >
          {busy && !enabled ? 'Saving…' : 'Turn WhatsApp live on'}
        </Button></Gate>
        <Gate rpc="admin_set_leads_live"><Button
          className="min-h-11"
          variant="secondary"
          disabled={locked || busy || !enabled}
          onClick={() => void save(false)}
        >
          {busy && enabled ? 'Saving…' : 'Pause WhatsApp leads'}
        </Button></Gate>
      </div>
    </section>
  );
}
