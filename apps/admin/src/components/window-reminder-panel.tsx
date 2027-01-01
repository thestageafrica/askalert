'use client';

/** The reminder before the WhatsApp window closes (H26 A): what it did, when it goes, and what it can cost. */
import { Button, Input } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ErrorState, LoadingRows, Notice, Panel, StatGrid, StatTile, StatusBadge } from './admin-ui';

const n = z.coerce.number();
const schema = z.object({ on: z.boolean(), can_set: z.boolean(), offsets: z.array(n), max: n, opted_out: n, month_free_form: n, spans: z.array(z.object({ days: n, sent: n, tapped: n, stopped: n, not_sent: n })) });
export type WindowReminders = z.infer<typeof schema>;
/** Meta's free messages inside the window, for each business number and month, since 1 October 2026. */
const FREE = 1000;

/** "120, 60" → [120, 60], or null when something is not a time from 10 to 720 minutes. */
export function readOffsets(text: string): number[] | null {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  const list = [...new Set(parts.map(Number))].sort((a, b) => b - a);
  return list.length > 0 && list.length <= 4 && list.every((m) => Number.isInteger(m) && m >= 10 && m <= 720) ? list : null;
}

export function WindowReminderPanel({ data }: { data?: WindowReminders }) {
  const [view, setView] = useState<WindowReminders | null | undefined>(data);
  const [times, setTimes] = useState(data ? data.offsets.join(', ') : '');
  const [reason, setReason] = useState('');
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const parsed = schema.safeParse(client ? (await adminRpc(client, 'admin_window_reminders')).data : null);
    setView(parsed.success ? parsed.data : null);
    if (parsed.success) setTimes(parsed.data.offsets.join(', '));
  }, []);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  if (view === undefined) return <LoadingRows rows={3} />;
  if (view === null) return <ErrorState message="The figures did not load." onRetry={() => void load()} />;
  const offsets = readOffsets(times);
  const save = async () => {
    const client = adminBrowserClient();
    if (!client || !offsets) return;
    const { error } = await adminRpc(client, 'admin_save_window_reminders', { p_offsets: offsets, p_reason: reason.trim() });
    setSaid(error ? { ok: false, text: 'It was not saved.' } : { ok: true, text: 'Saved.' });
    if (!error) { setReason(''); void load(); }
  };
  return (
    <div className="space-y-4">
      <Panel title="Reminder before the window closes" description="Only to people with an open request, a booking or an unread chat. Never in their quiet hours." actions={<StatusBadge tone={view.on ? 'success' : 'neutral'}>{view.on ? 'On' : 'Off'}</StatusBadge>}>
        <div className="overflow-x-auto"><table className="w-full min-w-[26rem] text-left text-sm">
          <thead className="text-xs text-muted-foreground"><tr>{['Last', 'Sent', 'Tapped “Keep chat open”', 'Stopped reminders', 'Not sent'].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="tabular-nums">{view.spans.map((s) => <tr key={s.days} className="border-t border-border/60"><th scope="row" className="py-2 pr-3 font-medium">{s.days === 1 ? '24 hours' : `${s.days} days`}</th><td className="pr-3">{s.sent}</td><td className="pr-3">{s.tapped}</td><td className="pr-3">{s.stopped}</td><td>{s.not_sent}</td></tr>)}</tbody>
        </table></div>
        <p className="mt-3 text-sm text-muted-foreground">{view.opted_out.toLocaleString('en-NG')} {view.opted_out === 1 ? 'person' : 'people'} said “Don’t remind me”, here or in the app. After {view.max} taps in a row with no message in between, it stops by itself (Usage costs and limits, WhatsApp window).</p>
      </Panel>
      <Panel title="What it costs" tone={view.month_free_form > FREE ? 'warning' : 'neutral'}>
        <StatGrid className="lg:grid-cols-2"><StatTile label="Free-form messages sent this month" value={view.month_free_form.toLocaleString('en-NG')} hint="All of them, not only reminders" /><StatTile label="Free in a month" value={FREE.toLocaleString('en-NG')} hint="For each business number" /></StatGrid>
        <p className="mt-3 text-sm text-muted-foreground">Since 1 October 2026 Meta charges for messages inside the 24-hour window after the free ones. A reminder is one message, and our answer to a tap is another. The price for Nigeria is in Meta’s rate card (WhatsApp Manager, Insights, Pricing).</p>
      </Panel>
      {view.can_set ? <Panel title="When it goes" description="Minutes before the window closes, with a comma between. Up to four times.">
        <div className="max-w-md space-y-3">
          <Input label="Minutes before" value={times} error={offsets ? undefined : 'Use 1 to 4 times, each from 10 to 720 minutes.'} onChange={(event) => setTimes(event.target.value)} />
          <Input label="Why?" hint="At least 5 characters." maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
          {said ? <Notice tone={said.ok ? 'success' : 'danger'}>{said.text}</Notice> : null}
          <Button disabled={!offsets || reason.trim().length < 5} onClick={() => void save()}>Save</Button>
        </div>
      </Panel> : null}
    </div>
  );
}
