'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminRpc } from '../../lib/admin-rpc';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { ErrorState, LoadingRows, Panel } from '../admin-ui';

export type Undelivered = { waiting: number; reasons: { reason: string; count: number }[] };

/** Every reason the database can give, in plain words. */
export const UNDELIVERED_WORDS: Readonly<Record<string, string>> = {
  no_template: 'No template: the person last wrote more than 24 hours ago, and no approved template exists',
  window_closed: 'The person last wrote more than 24 hours ago',
  shadow_mode: 'Test setting: WhatsApp is not live',
  not_allowlisted: 'Test setting: the number is not on the pilot list',
  opted_out: 'The person sent STOP',
  quiet_hours_too_old: 'Kept for the morning, then too old to send',
  chat_blocked: 'The person blocked the sender',
  number_unavailable: 'The number cannot be reached',
  allowance_used: 'The WhatsApp allowance is used up',
  send_failed: 'WhatsApp refused it or did not answer',
  other: 'Another reason',
};

const DAYS = 7;

export function UndeliveredList({ data }: { data: Undelivered }) {
  return (
    <>
      {data.reasons.length === 0 ? (
        <p className="text-sm">Every WhatsApp message in the last {DAYS} days was sent.</p>
      ) : (
        <ul className="divide-y divide-border/70 text-sm">
          {data.reasons.map((row) => (
            <li key={row.reason} className="flex min-h-11 items-center justify-between gap-4 py-2">
              <span>{UNDELIVERED_WORDS[row.reason] ?? UNDELIVERED_WORDS.other}</span>
              <span className="font-extrabold tabular-nums">{row.count.toLocaleString('en-NG')}</span>
            </li>
          ))}
        </ul>
      )}
      {data.waiting > 0 ? <p className="mt-3 text-sm text-muted-foreground">Waiting for the morning: {data.waiting.toLocaleString('en-NG')}</p> : null}
    </>
  );
}

export function UndeliveredWhatsApp() {
  const [data, setData] = useState<Undelivered | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return;
    const result = await adminRpc<Undelivered>(client, 'admin_whatsapp_undelivered', { p_days: DAYS });
    setFailed(Boolean(result.error));
    if (!result.error && result.data) setData(result.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Panel title="WhatsApp messages not delivered" description={`The last ${DAYS} days, counted by reason.`}>
      {failed ? <ErrorState message="The counts could not be read." onRetry={() => void load()} /> : data ? <UndeliveredList data={data} /> : <LoadingRows label="Counting" />}
    </Panel>
  );
}
