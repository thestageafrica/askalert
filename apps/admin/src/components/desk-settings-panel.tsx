'use client';

import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import {
  WEEKDAYS,
  defaultDeskSettings,
  parseDeskSettings,
  type BusinessHours,
  type DeskSettingsInput,
} from '../lib/desk-hours';
import {
  loadDeskSettings,
  loadSoundSettings,
  saveDeskSettings,
  saveSoundSettings,
} from '../lib/admin-notifications';
import {
  requestDesktopAlerts,
  unlockAdminSounds,
  type SoundPrefs,
} from '../lib/admin-sounds';
import { adminBrowserClient } from '../lib/supabase-browser';
import { useAdminNotifications } from './admin-notifications';

const DAY_LABEL: Record<(typeof WEEKDAYS)[number], string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

/** Off unless the owner turns it on: one short line to the buyer while staff hold their WhatsApp chat. */
function TakeoverHoldingReply({ locked }: { locked: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const client = adminBrowserClient() as unknown as HoldingClient | null;
    void client?.rpc('whatsapp_takeover_holding_reply').then(({ data }) => setEnabled(data === true));
  }, []);

  async function change(next: boolean) {
    const client = adminBrowserClient() as unknown as HoldingClient | null;
    if (!client) return;
    const { error } = await client.rpc('set_whatsapp_takeover_holding_reply', { p_enabled: next });
    if (error) setNotice('Only the owner can change this.');
    else {
      setEnabled(next);
      setNotice(null);
    }
  }

  return (
    <div>
      <label className="flex min-h-11 items-center gap-3 text-sm text-foreground">
        <input type="checkbox" className="h-5 w-5" checked={enabled} disabled={locked} onChange={(event) => void change(event.target.checked)} />
        While staff have a chat, tell the buyer their message arrived
      </label>
      {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
    </div>
  );
}

type HoldingClient = {
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export function DeskSettingsPanel({ locked }: { locked: boolean }) {
  const [settings, setSettings] = useState<DeskSettingsInput>(defaultDeskSettings);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadDeskSettings().then((result) => {
      setSettings(result.settings);
      if (result.error) setNotice(result.error);
    });
  }, []);

  function updateDay(day: keyof BusinessHours, field: 'start' | 'end', value: string) {
    setSettings((current) => ({
      ...current,
      businessHours: {
        ...current.businessHours,
        [day]: { ...current.businessHours[day], [field]: value },
      },
    }));
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Desk hours and escalation</h2>
        <TakeoverHoldingReply locked={locked} />
        <p className="mt-1 text-sm text-muted-foreground">
          During these hours, an unanswered human request warns the team, then emails operations.
          Outside these hours, the buyer gets one away message per day.
        </p>
      </div>
      <Input
        label="Timezone"
        value={settings.timezone}
        disabled={locked}
        onChange={(event) => setSettings((current) => ({ ...current, timezone: event.target.value }))}
      />
      <div className="space-y-2">
        {WEEKDAYS.map((day) => (
          <div key={day} className="grid grid-cols-1 gap-2 sm:grid-cols-[7rem_1fr_1fr] sm:items-end">
            <p className="text-sm font-semibold text-foreground">{DAY_LABEL[day]}</p>
            <Input
              label="Opens"
              type="time"
              value={settings.businessHours[day].start}
              disabled={locked}
              onChange={(event) => updateDay(day, 'start', event.target.value)}
            />
            <Input
              label="Closes"
              type="time"
              value={settings.businessHours[day].end}
              disabled={locked}
              onChange={(event) => updateDay(day, 'end', event.target.value)}
            />
          </div>
        ))}
        <p className="text-xs text-muted-foreground">Leave both times empty to close that day.</p>
      </div>
      <label className="flex w-full flex-col gap-1.5 text-sm text-foreground">
        <span className="font-medium">Away message</span>
        <textarea
          className="min-h-24 w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:bg-navy-900 dark:text-surface"
          value={settings.awayMessage}
          disabled={locked}
          maxLength={500}
          onChange={(event) => setSettings((current) => ({ ...current, awayMessage: event.target.value }))}
        />
        <span className="text-muted-foreground">Use {'{{next_open}}'} for the next opening time.</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Warning after (minutes)"
          type="number"
          min={1}
          value={String(settings.slaWarnMinutes)}
          disabled={locked}
          onChange={(event) =>
            setSettings((current) => ({ ...current, slaWarnMinutes: Number(event.target.value) }))
          }
        />
        <Input
          label="Breach after (minutes)"
          type="number"
          min={2}
          value={String(settings.slaBreachMinutes)}
          disabled={locked}
          onChange={(event) =>
            setSettings((current) => ({ ...current, slaBreachMinutes: Number(event.target.value) }))
          }
        />
      </div>
      <Input
        label="Operations email"
        type="email"
        value={settings.operationsEmail}
        disabled={locked}
        hint="We email this address when a wait breaches the limit."
        onChange={(event) =>
          setSettings((current) => ({ ...current, operationsEmail: event.target.value }))
        }
      />
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-foreground">
        <input
          type="checkbox"
          className="size-5"
          checked={settings.escalationEnabled}
          disabled={locked}
          onChange={(event) =>
            setSettings((current) => ({ ...current, escalationEnabled: event.target.checked }))
          }
        />
        Escalation on
      </label>
      {notice ? <p className="text-sm font-medium text-foreground">{notice}</p> : null}
      <Button
        disabled={locked || busy}
        onClick={() => {
          const parsed = parseDeskSettings({
            ...settings,
            operationsEmail: settings.operationsEmail.trim(),
            awayMessage: settings.awayMessage.trim(),
            timezone: settings.timezone.trim(),
          });
          if (!parsed) {
            setNotice('Check the hours, email, and warning times.');
            return;
          }
          setBusy(true);
          void saveDeskSettings(parsed).then((result) => {
            setBusy(false);
            setNotice(result.ok ? 'Desk settings saved.' : result.error);
          });
        }}
      >
        Save desk settings
      </Button>
    </section>
  );
}

export function SoundSettingsPanel() {
  const { applySoundPrefs } = useAdminNotifications();
  const [prefs, setPrefs] = useState<SoundPrefs>({
    enabled: true,
    volume: 0.7,
    playWhenHidden: true,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadSoundSettings().then((result) => {
      setPrefs(result.prefs);
      applySoundPrefs(result.prefs);
      if (result.error) setNotice(result.error);
    });
  }, [applySoundPrefs]);

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold text-foreground">Notification sounds</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          These choices stay on your account. A browser still needs one click before it will play audio.
        </p>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-foreground">
        <input
          type="checkbox"
          className="size-5"
          checked={prefs.enabled}
          onChange={(event) => setPrefs((current) => ({ ...current, enabled: event.target.checked }))}
        />
        Sound on
      </label>
      <label className="flex min-h-11 flex-col gap-2 text-sm text-foreground">
        <span className="font-medium">Volume {Math.round(prefs.volume * 100)}%</span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(prefs.volume * 100)}
          className="min-h-11 w-full"
          onChange={(event) =>
            setPrefs((current) => ({ ...current, volume: Number(event.target.value) / 100 }))
          }
        />
      </label>
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-foreground">
        <input
          type="checkbox"
          className="size-5"
          checked={prefs.playWhenHidden}
          onChange={(event) =>
            setPrefs((current) => ({ ...current, playWhenHidden: event.target.checked }))
          }
        />
        Play when the tab is hidden
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          className="min-h-11"
          onClick={() => {
            unlockAdminSounds();
            setNotice('Sounds are allowed in this browser.');
          }}
        >
          Allow sounds in this browser
        </Button>
        <Button variant="ghost" className="min-h-11" onClick={() => requestDesktopAlerts()}>
          Allow desktop alerts
        </Button>
      </div>
      {notice ? <p className="text-sm font-medium text-foreground">{notice}</p> : null}
      <Button
        disabled={busy}
        onClick={() => {
          setBusy(true);
          unlockAdminSounds();
          applySoundPrefs(prefs);
          void saveSoundSettings(prefs).then((result) => {
            setBusy(false);
            setNotice(result.ok ? 'Sound settings saved.' : result.error);
          });
        }}
      >
        Save sound settings
      </Button>
    </section>
  );
}
