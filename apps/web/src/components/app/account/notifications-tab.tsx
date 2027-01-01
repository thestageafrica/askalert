'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Sheet } from '@askalert/ui';
import { loadOffers, offersCap, saveOffers } from '../../../lib/app/announcements';
import { useAppLimit } from '../../../lib/app/app-limits';
import { getPushPermissionState, subscribeToPush, type PushPermissionState } from '../../../lib/app/push-client';
import { closingTime, useWhatsAppWindow, windowView, type WhatsAppWindow } from '../../../lib/app/whatsapp-window';
import { useAuth } from '../../../lib/auth/auth-provider';
import { authClient } from '../../../lib/auth/supabase-auth';
import { loadDeviceSubscription, loadPrefs, settingsPath, type DeviceSubscription, type NotificationPrefs } from '../../../lib/notifications/prefs';
import { InstallSteps } from '../install-steps';
import { Row, RowCard, StatusChip, SwitchButton } from '../settings-parts';

export type PushLine = { word: string; tone: 'good' | 'warning' | 'neutral'; note: string; action?: 'Turn on' | 'Fix' };

/** What push really does on this phone: the browser's answer, whether this phone is saved for the account, and the person's own switch. */
export function pushLine(state: PushPermissionState, device: DeviceSubscription, prefOn: boolean): PushLine {
  if (state === 'unsupported') return { word: 'Not available', tone: 'neutral', note: 'This browser cannot show push alerts.' };
  if (state === 'ios_needs_homescreen') return { word: 'Add to Home Screen first', tone: 'warning', note: 'On iPhone, push works from the Home Screen icon.', action: 'Fix' };
  if (state === 'blocked') return { word: 'Blocked', tone: 'warning', note: 'Notifications are blocked in your browser.', action: 'Fix' };
  if (!prefOn) return { word: 'Off', tone: 'neutral', note: 'You switched push off. Turn it on in the settings below.' };
  if (state === 'default') return { word: 'Off', tone: 'warning', note: 'Alerts reach you when the app is closed.', action: 'Turn on' };
  if (device === 'checking') return { word: 'Checking', tone: 'neutral', note: 'Looking at this phone.' };
  return device === 'subscribed' ? { word: 'Working', tone: 'good', note: 'Alerts reach this phone when the app is closed.' }
    : { word: 'Off', tone: 'warning', note: 'This phone is not saved for your account.', action: 'Turn on' };
}

/** The chat window is the 24 hours after their last message. The server says it only while that feature is on. */
export function whatsAppLine(verified: boolean, prefOn: boolean, w: WhatsAppWindow | null, now: number): { word: string; tone: 'good' | 'neutral'; note: string } {
  if (!verified) return { word: 'Not set up', tone: 'neutral', note: 'Add your number on the Profile tab.' };
  if (!prefOn) return { word: 'Off', tone: 'neutral', note: 'You switched WhatsApp off. Turn it on in the settings below.' };
  if (!w?.enabled || w.card === 'none') return { word: 'On', tone: 'good', note: 'Messages go to your verified number.' };
  return windowView(w, now).state !== 'closed' && w.closesAt !== null
    ? { word: 'Chat open', tone: 'good', note: `We can write to you until ${closingTime(w.closesAt, now)}.` }
    : { word: 'Chat closed', tone: 'neutral', note: 'Send us a WhatsApp message to open it for 24 hours.' };
}

const clock = (hour: number): string => `${hour % 12 === 0 ? 12 : hour % 12}${hour < 12 ? 'am' : 'pm'}`;
/** The hours come from the server. Until they are read, the line has none. */
export const quietHoursLine = (start: number | null, end: number | null): string =>
  `${start === null || end === null ? 'Quiet hours: at night, Lagos time.' : `Quiet hours: ${clock(start)} to ${clock(end)} Lagos time.`} Urgent notices such as payment due and visit reminders still come.`;

export function OffersRow() {
  const [on, setOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const cap = offersCap(useAppLimit('announcement_whatsapp_days'));
  useEffect(() => { void loadOffers().then((offers) => setOn(offers?.whatsapp ?? null)); }, []);
  const change = async (next: boolean) => {
    const before = on;
    setOn(next);
    const saved = await saveOffers('whatsapp', next);
    setFailed(saved === null);
    setOn(saved ? saved.whatsapp : before);
  };
  return (
    <Row icon="tag" label="Offers and news" note={<>
      WhatsApp messages with offers, tips and news. {on ? 'On.' : 'Off. Only if you turn it on.'} {cap} Reply STOP any time.
      {failed ? <span role="alert" className="block font-semibold text-danger">Could not save. Try again.</span> : null}
    </>}>
      <SwitchButton checked={on === true} label="Offers and news" disabled={on === null} onChange={(next) => void change(next)} />
    </Row>
  );
}

export function NotificationsTab({ audience, notificationsPath, unreadCount }: { audience: 'buyer' | 'vendor'; notificationsPath: string; unreadCount: number }) {
  const { user, profile } = useAuth();
  const [state, setState] = useState<PushPermissionState>('default');
  const [device, setDevice] = useState<DeviceSubscription>('checking');
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [help, setHelp] = useState<'install' | 'blocked' | null>(null);
  const { window: w, now } = useWhatsAppWindow(audience);
  const userId = user?.id;
  const quiet = quietHoursLine(useAppLimit('quiet_start_hour'), useAppLimit('quiet_end_hour'));
  // Staff can switch quiet hours off for every channel. Then there is nothing to say.
  const quietOn = useAppLimit('quiet_hours_on') !== 0;

  const look = useCallback(async () => {
    setState(getPushPermissionState());
    const client = authClient();
    if (client && userId) setDevice(await loadDeviceSubscription(client));
  }, [userId]);
  useEffect(() => {
    void look();
    const client = authClient();
    if (client && userId) void loadPrefs(client, audience).then((result) => { if (result.ok) setPrefs(result.data); });
  }, [audience, look, userId]);

  const push = pushLine(state, device, prefs?.push ?? true);
  const whatsApp = whatsAppLine(Boolean(profile?.phoneVerifiedAt), prefs?.whatsapp ?? true, w, now);
  const fix = async () => {
    if (push.action === 'Fix') return setHelp(state === 'blocked' ? 'blocked' : 'install');
    setBusy(true);
    setMessage(null);
    const result = await subscribeToPush();
    await look();
    setBusy(false);
    setMessage(result.ok ? 'Push is on for this phone.' : result.error ?? 'Push is still off. Allow notifications when your browser asks, then try again.');
  };

  return (
    <>
      <RowCard label="How we reach you">
        <Row icon="bell" label="Push on this phone" note={push.note} chip={<StatusChip tone={push.tone}>{push.word}</StatusChip>}>
          {push.action ? <Button type="button" variant="secondary" className="min-h-11 shrink-0 px-4 text-sm" loading={busy} onClick={() => void fix()}>{push.action}</Button> : null}
        </Row>
        <Row icon="chat" label="WhatsApp" note={whatsApp.note} chip={<StatusChip tone={whatsApp.tone}>{whatsApp.word}</StatusChip>} />
      </RowCard>
      {message ? <p role="status" className="px-1 text-sm font-semibold text-foreground">{message}</p> : null}
      <RowCard label="What you get">
        <OffersRow />
        <Row icon="settings" label="Email, WhatsApp and push settings" note="Choose what reaches you, and where" href={settingsPath(audience)} />
        {quietOn ? <li className="flex items-center gap-3 px-3.5 py-3">
          <svg viewBox="0 0 24 24" className="size-5 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" /></svg>
          <p className="text-xs leading-relaxed text-muted-foreground">{quiet}</p>
        </li> : null}
      </RowCard>
      <RowCard label="Notification centre">
        <Row icon="bell" label={`Notification centre${unreadCount > 0 ? ` (${unreadCount})` : ''}`} href={notificationsPath} />
      </RowCard>
      <Sheet open={help !== null} onOpenChange={(open) => { if (!open) setHelp(null); }} title={help === 'blocked' ? 'Allow notifications' : 'Add AskAlert to your home screen'}>
        {help === 'blocked' ? (
          <ol className="list-decimal space-y-2 pl-5 text-sm text-foreground">
            <li>Open the settings of this site: tap the icon beside the address at the top of your browser.</li>
            <li>Find Notifications and choose Allow.</li>
            <li>Come back here and open this page again.</li>
          </ol>
        ) : <InstallSteps />}
      </Sheet>
    </>
  );
}
