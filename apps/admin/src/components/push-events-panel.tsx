'use client';

import { Gate } from './gate';
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../lib/supabase-browser';
import { PUSH_EVENTS_KEY, defaultStatus, formatChanged, loadChatPushSeconds, loadSwitchStatus, saveChatPushSeconds, savePushEvents, CHAT_PUSH_SECONDS, type SwitchStatus } from '../lib/global-switches';
import type { VerificationRulesClient } from '../lib/verification-rules';

/** Super admin only. The push kill switch. On: push goes out as normal. Off: only locked messages and the test push still send. */
export function PushEventsPanel({ locked }: { locked: boolean }) {
  const [status, setStatus] = useState<SwitchStatus>(defaultStatus(PUSH_EVENTS_KEY));
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [askOff, setAskOff] = useState(false);
  const [seconds, setSeconds] = useState(String(CHAT_PUSH_SECONDS.fallback));

  async function refresh() {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) {
      setNotice('Supabase is not configured, so this setting is not saved.');
      return;
    }
    const window = await loadChatPushSeconds(client);
    if (window.ok) setSeconds(String(window.value));
    const result = await loadSwitchStatus(client);
    if (result.ok) {
      setStatus(result.value[PUSH_EVENTS_KEY] ?? defaultStatus(PUSH_EVENTS_KEY));
      setLoaded(true);
    } else {
      setNotice(result.error);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function save(enabled: boolean) {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) return;
    setBusy(true);
    const result = await savePushEvents(client, enabled);
    setBusy(false);
    setAskOff(false);
    if (result.ok) {
      setNotice(enabled ? 'Saved. Push goes out as normal within a minute.' : 'Saved. Push is paused within a minute. In-app notices are not affected.');
      await refresh();
    } else {
      setNotice(result.error);
    }
  }

  async function saveSeconds() {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) return;
    setBusy(true);
    const result = await saveChatPushSeconds(client, Number(seconds));
    setBusy(false);
    setNotice(result.ok ? 'Saved. The new chat push window applies to the next message.' : result.error);
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Push for events</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Turn this off to pause push for every event. Only locked messages and the test push still send. In-app notices are never
          affected. Only a super admin can change this.{locked ? ' Your role can only read it.' : ''}
        </p>
      </div>
      <div className="space-y-2 rounded-2xl border border-border p-4">
        <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
          <input
            type="checkbox"
            className="mt-0.5 size-5"
            checked={status.enabled}
            disabled={locked || busy || !loaded}
            onChange={(event) => {
              if (event.target.checked) void save(true);
              else setAskOff(true);
            }}
          />
          <span>
            <span className="block font-semibold">Push for events</span>
            <span className="block text-muted-foreground">On: push goes out as normal. Off: only locked messages and the test push still send.</span>
            <span className="block text-muted-foreground">{loaded ? formatChanged(status) : 'Loading…'}</span>
          </span>
        </label>
        {askOff ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-orange-700">People will not get push for new quotes, bookings or messages.</p>
            <div className="flex flex-wrap gap-3">
              <Gate rpc="set_push_events_enabled"><Button disabled={busy} onClick={() => void save(false)}>
                Pause push
              </Button></Gate>
              <Button variant="secondary" disabled={busy} onClick={() => setAskOff(false)}>
                Keep it on
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      <div className="space-y-2 rounded-2xl border border-border p-4">
        <label className="block text-sm text-foreground">
          <span className="block font-semibold">Seconds between chat pushes</span>
          <span className="block text-muted-foreground">
            One push per person and conversation in this time, counted from the last one sent. From {CHAT_PUSH_SECONDS.min} to {CHAT_PUSH_SECONDS.max}.
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={CHAT_PUSH_SECONDS.min}
            max={CHAT_PUSH_SECONDS.max}
            className="mt-2 min-h-11 w-32 rounded-xl border border-border bg-background px-3 text-foreground"
            value={seconds}
            disabled={locked || busy || !loaded}
            onChange={(event) => setSeconds(event.target.value)}
          />
        </label>
        <Button disabled={locked || busy || !loaded} onClick={() => void saveSeconds()}>
          Save window
        </Button>
      </div>
      {notice ? (
        <p className="text-sm font-medium text-foreground" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
