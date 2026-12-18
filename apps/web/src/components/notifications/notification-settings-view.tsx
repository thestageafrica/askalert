'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  DEFAULT_PREFS,
  LOCKED_LINE,
  PREF_GROUPS,
  applyToggle,
  loadPrefs,
  savePref,
  sendTestPush,
  type NotificationMode,
  type NotificationPrefs,
  type PrefChannel,
  type PrefGroup,
} from '../../lib/notifications/prefs';

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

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

const CHANNELS: ReadonlyArray<{ key: PrefChannel; title: string; blurb: string }> = [
  { key: 'email', title: 'Email', blurb: 'Notices to your inbox' },
  { key: 'whatsapp', title: 'WhatsApp', blurb: 'Messages on WhatsApp' },
  { key: 'push', title: 'Push', blurb: 'Alerts on this phone or browser' },
];

export function NotificationSettingsView({ mode }: { mode: NotificationMode }) {
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS(mode));
  const [loaded, setLoaded] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [save, setSave] = useState<{ state: SaveState; key: string }>({ state: 'idle', key: '' });
  const [test, setTest] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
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

  const sendTest = () => {
    const client = authClient();
    if (!client) {
      setTest('failed');
      return;
    }
    setTest('sending');
    void sendTestPush(client, mode).then((ok) => setTest(ok ? 'sent' : 'failed'));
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

              {hasGroups ? (
                <ul className={cn('mt-2 divide-y divide-border/60 border-t border-border/60', !masterOn && 'opacity-50')}>
                  {PREF_GROUPS.map((group) => {
                    const groupOn = (channel.key === 'email' ? prefs.email_groups : prefs.whatsapp_groups)[group.key];
                    return (
                      <li key={group.key} className="flex min-h-12 items-center justify-between gap-3 py-1">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">{group.label[mode]}</p>
                          <p className="text-xs text-muted-foreground">{group.hint[mode]}</p>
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
                <div className="mt-2 border-t border-border/60 pt-3">
                  <Button type="button" variant="secondary" className="min-h-11 w-full" disabled={!masterOn || test === 'sending'} onClick={sendTest}>
                    {test === 'sending' ? 'Sending…' : 'Send a test'}
                  </Button>
                  <p role="status" aria-live="polite" className="mt-2 text-xs text-muted-foreground">
                    {test === 'sent' ? 'Test sent. It should arrive in a few seconds.' : null}
                    {test === 'failed' ? <span className="text-danger">Could not send the test. Allow notifications for this browser first.</span> : null}
                  </p>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <p className="mt-4 rounded-2xl bg-card-muted px-4 py-3 text-xs font-semibold text-muted-foreground">{LOCKED_LINE}</p>
    </div>
  );
}
