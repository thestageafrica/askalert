'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WINDOW_COPY } from '@askalert/core';
import { Button, cn } from '@askalert/ui';
import { useWhatsAppWindow } from '../../lib/app/whatsapp-window';
import { authClient } from '../../lib/auth/supabase-auth';
import { getPushPermissionState, pushStateLabel, subscribeToPush } from '../../lib/app/push-client';
import {
  DEFAULT_PREFS,
  LOCKED_LINE,
  PREF_GROUPS,
  applyToggle,
  loadDeviceSubscription,
  loadPrefs,
  savePref,
  sendTestPush,
  testPushMessage,
  type DeviceSubscription,
  type NotificationMode,
  type NotificationPrefs,
  type PrefChannel,
  type PrefGroup,
  type TestPushResult,
} from '../../lib/notifications/prefs';
import { OffersSection } from './offers-section';
import { PushDevicesSection } from './push-devices-section';

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';
type TestState = { state: 'idle' | 'sending' } | { state: 'done'; result: TestPushResult };

/** Under the Push switch: whether this device is subscribed, the test button, and what the last test really did. */
export function PushTestSection({
  masterOn,
  device,
  test,
  turnOnNote,
  turningOn,
  onSend,
  onTurnOn,
}: {
  masterOn: boolean;
  device: DeviceSubscription;
  test: TestState;
  turnOnNote: string | null;
  turningOn: boolean;
  onSend: () => void;
  onTurnOn: () => void;
}) {
  const message = test.state === 'done' ? testPushMessage(test.result) : null;
  return (
    <div className="mt-2 space-y-3 border-t border-border/60 pt-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p role="status" aria-live="polite" className="text-sm font-medium text-foreground">
          {device === 'checking' ? 'Checking this device…' : null}
          {device === 'subscribed' ? 'This device is subscribed' : null}
          {device === 'not_subscribed' ? 'This device is not subscribed' : null}
        </p>
        {device === 'not_subscribed' ? (
          <Button type="button" variant="secondary" className="min-h-11 shrink-0" disabled={turningOn} onClick={onTurnOn}>
            {turningOn ? 'Turning on…' : 'Turn on'}
          </Button>
        ) : null}
      </div>
      {turnOnNote ? <p className="text-xs text-danger">{turnOnNote}</p> : null}
      <Button type="button" variant="secondary" className="min-h-11 w-full" disabled={!masterOn || test.state === 'sending'} onClick={onSend}>
        {test.state === 'sending' ? 'Sending…' : 'Send a test'}
      </Button>
      <p role="status" aria-live="polite" className={cn('text-xs', message?.tone === 'problem' ? 'text-danger' : 'text-muted-foreground')}>
        {!masterOn ? 'Push is switched off. Turn it on above to send a test.' : null}
        {masterOn && message ? message.text : null}
      </p>
    </div>
  );
}

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      // 44px touch target around a 48x28 track.
      className="flex min-h-11 min-w-12 shrink-0 items-center justify-end disabled:opacity-50"
    >
      <span className={cn('relative block h-7 w-12 rounded-full transition', checked ? 'bg-orange-500' : 'bg-border')}>
        <span className={cn('absolute top-0.5 size-6 rounded-full bg-surface shadow transition', checked ? 'left-[1.35rem]' : 'left-0.5')} />
      </span>
    </button>
  );
}

/** Stops the pull-up that asks for a new WhatsApp message. Shown only while that feature is on. */
function WindowReminder({ mode }: { mode: NotificationMode }) {
  const { window: w, tap } = useWhatsAppWindow(mode);
  const [failed, setFailed] = useState(false);
  if (!w?.enabled) return null;
  return (
    <div className="mt-2 flex min-h-12 items-center justify-between gap-3 border-t border-border/60 pt-2">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{WINDOW_COPY.setting.title}</p>
        <p role={failed ? 'alert' : undefined} className="text-xs text-muted-foreground">{failed ? WINDOW_COPY.setting.failed : WINDOW_COPY.setting.hint}</p>
      </div>
      <Switch checked={w.muted} label={WINDOW_COPY.setting.title} disabled={false} onChange={(next) => void tap(next ? 'mute' : 'unmute').then((ok) => setFailed(!ok))} />
    </div>
  );
}

const CHANNELS: ReadonlyArray<{ key: PrefChannel; title: string; blurb: string }> = [
  { key: 'email', title: 'Email', blurb: 'Notices to your inbox' },
  { key: 'whatsapp', title: 'WhatsApp', blurb: 'Messages on WhatsApp' },
  { key: 'push', title: 'Push', blurb: 'Alerts on this phone or browser' },
];

export function NotificationSettingsView({ mode }: { mode: NotificationMode }) {
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS(mode));
  const [loaded, setLoaded] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [save, setSave] = useState<{ state: SaveState; key: string }>({ state: 'idle', key: '' });
  const [test, setTest] = useState<TestState>({ state: 'idle' });
  const [device, setDevice] = useState<DeviceSubscription>('checking');
  const [turningOn, setTurningOn] = useState(false);
  const [turnOnNote, setTurnOnNote] = useState<string | null>(null);
  const [devicesVersion, setDevicesVersion] = useState(0);
  const deviceResults = useMemo(
    () => Object.fromEntries((test.state === 'done' ? (test.result.devices ?? []) : []).map((d) => [d.id, d.outcome])),
    [test],
  );
  const latest = useRef(prefs);
  latest.current = prefs;

  useEffect(() => {
    const client = authClient();
    if (!client) {
      setLoaded('failed');
      return;
    }
    let cancelled = false;
    void loadPrefs(client, mode).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setPrefs(result.data);
        setLoaded('ready');
      } else {
        setLoaded('failed');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const toggle = useCallback(
    (channel: PrefChannel, group: PrefGroup | null, on: boolean) => {
      const client = authClient();
      const key = `${channel}:${group ?? 'all'}`;
      const before = latest.current;
      setPrefs(applyToggle(before, channel, group, on));
      setSave({ state: 'saving', key });
      if (!client) {
        setPrefs(before);
        setSave({ state: 'failed', key });
        return;
      }
      void savePref(client, mode, channel, group, on).then((result) => {
        if (result.ok) {
          setPrefs(result.data);
          setSave({ state: 'saved', key });
        } else {
          setPrefs(before);
          setSave({ state: 'failed', key });
        }
      });
    },
    [mode],
  );

  const refreshDevice = useCallback(() => {
    const client = authClient();
    if (!client) {
      setDevice('not_subscribed');
      return;
    }
    void loadDeviceSubscription(client).then(setDevice);
  }, []);

  useEffect(() => {
    refreshDevice();
  }, [refreshDevice]);

  const sendTest = () => {
    const client = authClient();
    if (!client) {
      setTest({ state: 'done', result: { ok: false, reason: 'not_signed_in', tried: 0, accepted: 0, failed: 0, removed: 0, errorCodes: {}, retryAfterSeconds: null } });
      return;
    }
    setTest({ state: 'sending' });
    void sendTestPush(client, mode).then((result) => {
      setTest({ state: 'done', result });
      refreshDevice();
      setDevicesVersion((n) => n + 1);
    });
  };

  const turnOn = () => {
    setTurningOn(true);
    setTurnOnNote(null);
    void subscribeToPush()
      .then((result) => {
        if (!result.ok) setTurnOnNote(result.error ?? `Could not turn on push on this device: ${pushStateLabel(result.state ?? getPushPermissionState()).toLowerCase()}.`);
      })
      .finally(() => {
        setTurningOn(false);
        refreshDevice();
        setDevicesVersion((n) => n + 1);
      });
  };

  const back = mode === 'vendor' ? '/vendor/notifications/' : '/app/notifications/';
  const modeName = mode === 'vendor' ? 'Vendor' : 'Buyer';

  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-24 pt-4">
      <Link href={back} className="inline-flex min-h-11 items-center text-sm font-semibold text-muted-foreground">
        ← Notifications
      </Link>
      <h1 className="mt-1 text-xl font-extrabold text-foreground">Notification settings</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {modeName} mode. These switches only change this mode. Everything is on until you turn it off.
      </p>

      <p role="status" aria-live="polite" className="mt-3 min-h-5 text-xs font-semibold text-muted-foreground">
        {save.state === 'saving' ? 'Saving…' : null}
        {save.state === 'saved' ? 'Saved.' : null}
        {save.state === 'failed' ? <span className="text-danger">Could not save. Your change was undone. Try again.</span> : null}
        {loaded === 'failed' ? <span className="text-danger">Could not load your settings. Sign in and try again.</span> : null}
        {loaded === 'loading' ? 'Loading your settings…' : null}
      </p>

      <div className="mt-2 space-y-3">
        {CHANNELS.map((channel) => {
          const masterOn = prefs[channel.key];
          const hasGroups = channel.key !== 'push';
          return (
            <section
              key={channel.key}
              aria-label={channel.title}
              className="rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]"
            >
              <div className="flex min-h-11 items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-foreground">{channel.title}</h2>
                  <p className="text-xs text-muted-foreground">{channel.blurb}</p>
                </div>
                <Switch checked={masterOn} label={`${channel.title} notifications`} disabled={loaded !== 'ready'} onChange={(next) => toggle(channel.key, null, next)} />
              </div>

              {channel.key === 'whatsapp' ? <WindowReminder mode={mode} /> : null}
              {hasGroups ? (
                <ul className={cn('mt-2 divide-y divide-border/60 border-t border-border/60', !masterOn && 'opacity-50')}>
                  {PREF_GROUPS.map((group) => {
                    const groupOn = (channel.key === 'email' ? prefs.email_groups : prefs.whatsapp_groups)[group.key];
                    return (
                      <li key={group.key} className="flex min-h-12 items-center justify-between gap-3 py-1">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">{group.label[mode]}</p>
                          <p className="text-xs text-muted-foreground">{(channel.key === 'whatsapp' ? group.whatsappHint?.[mode] : undefined) ?? group.hint[mode]}</p>
                        </div>
                        <Switch
                          checked={groupOn}
                          label={`${channel.title}: ${group.label[mode]}`}
                          disabled={loaded !== 'ready' || !masterOn}
                          onChange={(next) => toggle(channel.key, group.key, next)}
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <PushTestSection masterOn={masterOn} device={device} test={test} turnOnNote={turnOnNote} turningOn={turningOn} onSend={sendTest} onTurnOn={turnOn} />
              )}
            </section>
          );
        })}
        <OffersSection renderSwitch={(props) => <Switch {...props} />} />
        <PushDevicesSection version={devicesVersion} results={deviceResults} />
      </div>

      <p className="mt-4 rounded-2xl bg-card-muted px-4 py-3 text-xs font-semibold text-muted-foreground">{LOCKED_LINE}</p>
    </div>
  );
}
