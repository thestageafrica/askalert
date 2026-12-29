'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { WINDOW_COPY } from '@askalert/core';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { StatTile } from './admin-ui';

const statsSchema = z.object({
  enabled: z.boolean(),
  open_now: z.number().int(),
  accounts: z.number().int(),
  reply_mode: z.string().nullable(),
  days: z.array(z.object({ day: z.string(), open: z.number().int(), opened: z.number().int(), dismissed: z.number().int() })),
});
const COPY = WINDOW_COPY.admin;

/** How many people have an open window, and what they did with the pull-up. Counts only. */
export function WhatsAppWindowPanel() {
  const [data, setData] = useState<z.infer<typeof statsSchema> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const sb = adminBrowserClient();
    if (!sb) return;
    void adminRpc(sb, 'admin_whatsapp_window_stats', { p_days: 14 }).then(({ data: answer }) => {
      const parsed = statsSchema.safeParse(answer);
      if (parsed.success) setData(parsed.data);
      else setFailed(true);
    });
  }, []);
  return (
    <section aria-label={COPY.title} className="rounded-[1.5rem] border border-border/70 bg-card p-5 sm:p-6">
      <h2 className="text-base font-extrabold text-foreground">{COPY.title}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{COPY.intro} {COPY.settings}</p>
      {failed ? <p role="alert" className="mt-3 text-sm font-semibold text-danger">{COPY.failed}</p> : null}
      {data ? (
        <>
          {data.enabled ? null : <p className="mt-3 rounded-2xl bg-card-muted px-4 py-3 text-sm text-foreground">{COPY.off}</p>}
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <StatTile label={COPY.openNow} value={data.open_now} />
            <StatTile label={COPY.accounts} value={data.accounts} />
            <StatTile label={COPY.mode} value={data.reply_mode ?? COPY.modeUnknown} />
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>{[COPY.day, COPY.open, COPY.opened, COPY.dismissed].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody className="tabular-nums text-foreground">
                {data.days.map((d) => (
                  <tr key={d.day} className="border-t border-border/60">
                    <th scope="row" className="py-2 pr-3 font-medium">{new Date(`${d.day}T12:00:00Z`).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}</th>
                    <td className="py-2 pr-3">{d.open}</td><td className="py-2 pr-3">{d.opened}</td><td className="py-2 pr-3">{d.dismissed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
}
