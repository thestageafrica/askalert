'use client';

import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { missingWords, payoutMethodSchema, routeCountsSchema } from '../../lib/release-queue';
import { moneyProblem, type MoneyProblem } from '../../lib/money-errors';
import { MoneyProblemNotice } from '../money-problem';
import { FILTER_FIELD_CLASS, Notice } from '../admin-ui';
import type { z } from 'zod';

/** The default way payouts are paid (super admin), and which way recent ones went. */
export function PayoutMethod({ version, onSaved }: { version: number; onSaved: () => void }) {
  const [setting, setSetting] = useState<z.infer<typeof payoutMethodSchema> | null>(null);
  const [counts, setCounts] = useState<z.infer<typeof routeCountsSchema>>([]);
  const [choice, setChoice] = useState<'manual' | 'automatic'>('manual');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<MoneyProblem | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const [method, routes] = await Promise.all([adminRpc(sb, 'admin_get_payout_method', {}), adminRpc(sb, 'admin_payout_route_counts', {})]);
    const parsed = payoutMethodSchema.safeParse(method.data);
    if (parsed.success) {
      setSetting(parsed.data);
      setChoice(parsed.data.method);
    }
    const days = routeCountsSchema.safeParse(routes.data);
    if (days.success) setCounts(days.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load, version]);

  const save = async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    setSaved(false);
    const { error } = await adminRpc(sb, 'admin_set_payout_method', { p_method: choice, p_reason: reason.trim() });
    setProblem(error ? moneyProblem(error.message) : null);
    if (error) return;
    setSaved(true);
    setReason('');
    await load();
    onSaved();
  };

  if (!setting) return null;
  const missing = missingWords(setting.missing);
  return (
    <section aria-label="Default payout method" className="space-y-3 rounded-xl border border-border/60 p-3">
      <fieldset className="flex flex-wrap items-center gap-x-5">
        <legend className="text-sm font-extrabold">Default payout method (super admin)</legend>
        {(['manual', 'automatic'] as const).map((value) => (
          <label key={value} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input
              type="radio"
              name="payout-method"
              checked={choice === value}
              disabled={value === 'automatic' && missing.length > 0}
              onChange={() => setChoice(value)}
            />
            {value === 'manual' ? 'Manual: paid by hand' : 'Automatic: bank transfer'}
          </label>
        ))}
      </fieldset>
      {missing.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Automatic is not available because {missing.join(' and ')}.{' '}
          <Link href="/payments/#provider-settings" className="inline-flex min-h-11 items-center font-bold underline">
            Open Payments, Provider settings
          </Link>
        </p>
      ) : null}
      {choice !== setting.method ? (
        <div className="flex flex-wrap items-end gap-2">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for the change" aria-label="Reason for the change" className={`${FILTER_FIELD_CLASS} min-w-40 flex-1 text-sm`} />
          <Gate rpc="admin_set_payout_method"><Button type="button" disabled={reason.trim().length < 5} onClick={() => void save()}>Save method</Button></Gate>
        </div>
      ) : null}
      {problem ? <MoneyProblemNotice problem={problem} /> : null}
      {saved ? <Notice tone="success">Saved.</Notice> : null}
      {counts.length > 0 ? (
        <table className="w-full text-xs tabular-nums">
          <caption className="text-left font-bold">Released in the last 7 days</caption>
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 font-bold">Day</th>
              <th className="py-1 text-right font-bold">By bank transfer</th>
              <th className="py-1 text-right font-bold">By hand</th>
            </tr>
          </thead>
          <tbody>
            {counts.map((c) => (
              <tr key={c.day} className="border-t border-border/50">
                <td className="py-1">{c.day}</td>
                <td className="py-1 text-right">{c.by_transfer}</td>
                <td className="py-1 text-right">{c.by_hand}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
