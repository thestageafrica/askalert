'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { reminderPolicyFromRow, validateReminderPolicy } from '../lib/reminder-policy';

type TableReader = {
  from: (table: string) => {
    select: (cols: string) => { eq: (col: string, value: string) => { maybeSingle: () => Promise<{ data: unknown; error: unknown }> } };
  };
};

/** Free buyers and WhatsApp visit reminders. Off by default. Paying buyers always get them. */
export function ReminderWhatsAppPanel({ locked }: { locked: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [perMonth, setPerMonth] = useState('1');
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) {
      setNotice('Supabase is not configured.');
      return;
    }
    const { data, error } = await (sb as unknown as TableReader)
      .from('booking_policy_settings')
      .select('reminder_wa_free_enabled, reminder_wa_free_per_month')
      .eq('id', 'default')
      .maybeSingle();
    const parsed = reminderPolicyFromRow(data);
    if (error || !parsed) {
      setNotice('The reminder rules could not be loaded.');
      return;
    }
    setEnabled(parsed.enabled);
    setPerMonth(String(parsed.perMonth));
    setReady(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    const checked = validateReminderPolicy(enabled, perMonth);
    if (!checked.ok) {
      setNotice(checked.error);
      return;
    }
    if (!note.trim()) {
      setNotice('Add a reason before saving. It goes in the audit log.');
      return;
    }
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    setNotice(null);
    const { error } = await adminRpc(sb, 'admin_set_reminder_wa_policy', {
      p_free_enabled: checked.enabled,
      p_free_per_month: checked.perMonth,
      p_note: note.trim(),
    });
    setBusy(false);
    if (error) {
      setNotice(error.message.includes('permission_denied') ? 'Only a super admin can change the reminder rules.' : 'Could not save the reminder rules.');
      return;
    }
    setNote('');
    setNotice('Saved.');
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Visit reminders on WhatsApp</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Buyers on a plan with WhatsApp always get visit reminders there. Free buyers get them in the app and by push. You can let free buyers have a few
          WhatsApp reminders a month, at most one every 24 hours. Vendors use their monthly alert allowance, and reminders for paid visits are never limited.
        </p>
      </div>
      {!ready ? (
        <p className="text-sm text-muted-foreground">{notice ?? 'Loading…'}</p>
      ) : (
        <>
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input type="checkbox" className="mt-1 h-5 w-5" disabled={locked} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>
              <span className="font-medium">Give free buyers WhatsApp visit reminders</span>
              <span className="block text-muted-foreground">Off by default.</span>
            </span>
          </label>
          <Input
            label="Reminders per free buyer each month"
            type="number"
            inputMode="numeric"
            min={0}
            max={10}
            step={1}
            disabled={locked || !enabled}
            value={perMonth}
            onChange={(e) => setPerMonth(e.target.value)}
          />
          <Input label="Reason (goes in the audit log)" disabled={locked} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="button" disabled={locked || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save reminder rules'}
          </Button>
          {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
        </>
      )}
    </section>
  );
}
