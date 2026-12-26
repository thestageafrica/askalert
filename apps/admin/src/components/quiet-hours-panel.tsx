'use client';

import { Gate } from './gate';
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import {
  QUIET_CHANNELS,
  defaultStatus,
  formatChanged,
  loadSwitchStatus,
  quietKey,
  saveQuietSwitch,
  type QuietChannel,
  type SwitchStatus,
} from '../lib/global-switches';
import type { VerificationRulesClient } from '../lib/verification-rules';

const LABELS: Record<QuietChannel, string> = { whatsapp: 'WhatsApp', push: 'Push', email: 'Email' };

/** Super admin only. One quiet hours switch per channel. On: notices wait until 07:00. Off: sent at any hour. */
export function QuietHoursPanel({ locked }: { locked: boolean }) {
  const [statuses, setStatuses] = useState<Record<string, SwitchStatus>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [askOff, setAskOff] = useState<QuietChannel | null>(null);

  async function refresh() {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) {
      setNotice('Supabase is not configured, so this setting is not saved.');
      return;
    }
    const result = await loadSwitchStatus(client);
    if (result.ok) {
      setStatuses(result.value);
      setLoaded(true);
    } else {
      setNotice(result.error);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function save(channel: QuietChannel, enabled: boolean) {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) return;
    setBusy(true);
    const result = await saveQuietSwitch(client, channel, enabled);
    setBusy(false);
    setAskOff(null);
    if (result.ok) {
      setNotice(
        enabled
          ? 'Saved. Quiet hours hold this channel again within a minute.'
          : `Saved. ${result.value} waiting notice${result.value === 1 ? '' : 's'} will go out within two minutes.`,
      );
      await refresh();
    } else {
      setNotice(result.error);
    }
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Quiet hours</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Each person&apos;s quiet hours are 9pm to 7am Lagos time unless they chose others. In-app notices are never held. Payment
          due, booking confirmed, the check-in code, visit reminders and a request the buyer is working on are always sent.
          Only a super admin can change these.{locked ? ' Your role can only read them.' : ''}
        </p>
      </div>

      <ul className="space-y-3">
        {QUIET_CHANNELS.map((channel) => {
          const status = statuses[quietKey(channel)] ?? defaultStatus(quietKey(channel));
          return (
            <li key={channel} className="space-y-2 rounded-2xl border border-border p-4">
              <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5 size-5"
                  checked={status.enabled}
                  disabled={locked || busy || !loaded}
                  onChange={(event) => {
                    if (event.target.checked) void save(channel, true);
                    else setAskOff(channel);
                  }}
                />
                <span>
                  <span className="block font-semibold">{LABELS[channel]}</span>
                  <span className="block text-muted-foreground">On: notices wait until 07:00. Off: sent at any hour.</span>
                  <span className="block text-muted-foreground">{loaded ? formatChanged(status) : 'Loading…'}</span>
                </span>
              </label>
              {askOff === channel ? (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-orange-700">People may be notified at night.</p>
                  <div className="flex flex-wrap gap-3">
                    <Gate rpc="set_quiet_hours_switch"><Button disabled={busy} onClick={() => void save(channel, false)}>
                      Turn off for {LABELS[channel]}
                    </Button></Gate>
                    <Button variant="secondary" disabled={busy} onClick={() => setAskOff(null)}>
                      Keep it on
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {notice ? (
        <p className="text-sm font-medium text-foreground" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
