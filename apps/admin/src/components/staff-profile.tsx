'use client';

/** My profile and my settings (H25 F): the same for every member of staff, and only for themselves. */
import { Button, Input, useTheme } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { accountSecurity, useAdminAuth } from '../lib/admin-auth';
import { myEndpointEnd, pushState, removePushDevice, sendTestPush, turnPushOn, type PushState } from '../lib/admin-push';
import { adminRpc } from '../lib/admin-rpc';
import { playSecuritySound, unlockAdminSounds } from '../lib/admin-sounds';
import { profileProblem, staffDevicesSchema, type StaffDevice, type StaffSettings } from '../lib/staff-profile';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ErrorState, FilterChips, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';
import { SoundSettingsPanel } from './desk-settings-panel';
import { SectionTabs, type PageSection } from './section-tabs';
import { useSecurity } from './security-bell';
import { useStaffFaces } from './staff-avatar';
import { StaffPhotoPanel } from './staff-photo-panel';

const day = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });
type Said = { ok: boolean; text: string } | null;
const Says = ({ said }: { said: Said }) => (said ? <Notice tone={said.ok ? 'success' : 'danger'}>{said.text}</Notice> : null);
const Check = ({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) => (
  <label className="flex min-h-11 items-start gap-3 py-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-orange-500" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    <span><b className="block text-foreground">{label}</b>{hint ? <span className="text-muted-foreground">{hint}</span> : null}</span></label>
);

function Details({ settings }: { settings: StaffSettings }) {
  const { reloadSettings } = useSecurity();
  const { reload } = useStaffFaces();
  const [draft, setDraft] = useState({ name: settings.name, title: settings.title, phone: settings.phone });
  const [said, setSaid] = useState<Said>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const { error } = await adminRpc(client, 'save_my_staff_profile', { p_name: draft.name, p_title: draft.title, p_phone: draft.phone });
    setBusy(false);
    setSaid(error ? { ok: false, text: profileProblem(error.message) } : { ok: true, text: 'Saved.' });
    if (!error) { reloadSettings(); reload(); }
  };
  return (
    <Panel title="About you" description="Other staff see your name and job title. Your phone number stays between you and super admins.">
      <form className="max-w-md space-y-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <Input label="Display name" value={draft.name} maxLength={60} autoComplete="name" onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        <Input label="Job title" value={draft.title} maxLength={60} placeholder="Support lead" onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        <Input label="Phone (optional)" type="tel" value={draft.phone} maxLength={24} autoComplete="tel" onChange={(event) => setDraft({ ...draft, phone: event.target.value })} />
        <Says said={said} />
        <Button type="submit" loading={busy}>Save</Button>
      </form>
    </Panel>
  );
}

const PUSH_WORDS: Record<PushState, string> = {
  on: 'Push is on for this device.', ready: 'Push is off for this device.', unsupported: 'This browser has no push notices. Use Chrome, Edge, Firefox or Safari.',
  blocked: 'This browser blocks notices from Admin. Allow them in its site settings, then come back here.',
  iphone_install: 'On an iPhone or iPad, push works only when Admin is installed: open it in Safari, tap Share, then “Add to Home Screen”, and open it from there.',
};

function PushPanel({ settings, save }: { settings: StaffSettings; save: (change: Partial<StaffSettings>) => void }) {
  const { reloadSettings } = useSecurity();
  const [state, setState] = useState<PushState | null>(null);
  const [mine, setMine] = useState('');
  const [said, setSaid] = useState<Said>(null);
  const [busy, setBusy] = useState(false);
  const look = useCallback(async () => { const now = await pushState(); setState(now); setMine(now === 'on' ? await myEndpointEnd() : ''); }, []);
  useEffect(() => { void look(); }, [look]);
  const run = async (work: () => Promise<string | null>, done: string) => {
    setBusy(true);
    const problem = await work();
    setBusy(false);
    setSaid(problem ? { ok: false, text: problem } : { ok: true, text: done });
    reloadSettings();
    void look();
  };
  return (
    <Panel title="Push notices" description="They reach you when Admin is closed, and hold only a short title.">
      <div className="space-y-3">
        {settings.push_on ? null : <Notice>Push is off for all staff for now. You can add this device and send a test; the rest starts when a super admin turns it on.</Notice>}
        {state ? <p className="text-sm text-foreground">{PUSH_WORDS[state]}</p> : null}
        <div className="flex flex-wrap gap-2">
          {state === 'ready' ? <Button loading={busy} onClick={() => void run(turnPushOn, 'This device is added.')}>Turn on for this device</Button> : null}
          {settings.devices.length > 0 ? <Button variant="secondary" disabled={busy} onClick={() => void run(sendTestPush, 'Sent. It should arrive in a few seconds.')}>Send test push</Button> : null}
        </div>
        <Says said={said} />
        {settings.devices.length > 0 ? <ul className="divide-y divide-border/60">{settings.devices.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span><b>{d.label || 'A device'}</b>{d.endpoint_end === mine ? ' (this one)' : ''}<span className="block text-muted-foreground">{d.last_success_at ? `Last notice ${day(d.last_success_at)}` : `Added ${day(d.created_at)}`}</span></span>
            <Button variant="ghost" disabled={busy} onClick={() => void run(async () => { await removePushDevice(d.id, d.endpoint_end === mine); return null; }, 'Removed.')}>Remove</Button></li>))}</ul> : null}
        <Check label="Normal notices" hint="What the first bell shows." checked={settings.push_normal} onChange={(push_normal) => save({ push_normal })} />
        {settings.sees_security ? <Check label="Security alerts" hint="High and critical ones always come. They cannot be turned off here." checked disabled onChange={() => undefined} /> : null}
      </div>
    </Panel>
  );
}

function SecuritySoundPanel({ settings, save }: { settings: StaffSettings; save: (change: Partial<StaffSettings>) => void }) {
  const [volume, setVolume] = useState(Math.round(settings.security_volume * 100));
  return (
    <Panel title="Security sound" description="Its own sound, apart from the other notices.">
      <Check label="Play a sound for a new security event" checked={settings.security_sound} onChange={(security_sound) => save({ security_sound })} />
      <Check label="Repeat once a minute until somebody looks" hint="Only for critical events that are still open." checked={settings.security_repeat} onChange={(security_repeat) => save({ security_repeat })} />
      <label className="flex min-h-11 flex-col gap-1 py-2 text-sm font-semibold">Volume {volume}%
        <input type="range" min={0} max={100} value={volume} className="min-h-11 w-full max-w-md accent-orange-500" onChange={(event) => setVolume(Number(event.target.value))} onPointerUp={() => save({ security_volume: volume / 100 })} onKeyUp={() => save({ security_volume: volume / 100 })} /></label>
      <Button variant="secondary" onClick={() => { unlockAdminSounds(); playSecuritySound(`test:${Date.now()}`, volume / 100); }}>Enable alert sound and listen</Button>
    </Panel>
  );
}

function Alerts({ settings }: { settings: StaffSettings }) {
  const { reloadSettings } = useSecurity();
  const [now, setNow] = useState(settings);
  const [problem, setProblem] = useState(false);
  useEffect(() => setNow(settings), [settings]);
  const save = (change: Partial<StaffSettings>) => {
    const next = { ...now, ...change };
    setNow(next);
    const client = adminBrowserClient();
    if (client) void adminRpc(client, 'save_my_staff_alerts', { p_sound: next.security_sound, p_volume: next.security_volume, p_repeat: next.security_repeat, p_push_normal: next.push_normal }).then(({ error }) => { setProblem(Boolean(error)); reloadSettings(); });
  };
  return (
    <>
      {problem ? <Notice tone="danger">That did not save. Try again.</Notice> : null}
      <PushPanel settings={now} save={save} />
      {now.sees_security ? <SecuritySoundPanel settings={now} save={save} /> : null}
      <SoundSettingsPanel />
    </>
  );
}

function Devices() {
  const { signOut } = useAdminAuth();
  const [list, setList] = useState<StaffDevice[] | null | undefined>(undefined);
  const [said, setSaid] = useState<Said>(null);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const parsed = staffDevicesSchema.safeParse(client ? (await accountSecurity(client, { action: 'staff_devices' })).devices : null);
    setList(parsed.success ? parsed.data : null);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const others = async () => {
    const error = (await adminBrowserClient()?.auth.signOut({ scope: 'others' }))?.error;
    setSaid(error ? { ok: false, text: 'That did not work. Try again.' } : { ok: true, text: 'Every other device is signed out. One that is open now stops within the hour.' });
    void load();
  };
  return (
    <Panel title="Your devices" description="Browsers that signed in to your account in the last 90 days.">
      {list === undefined ? <LoadingRows rows={2} /> : list === null ? <ErrorState message="The list did not load." onRetry={() => void load()} /> : list.length === 0 ? <p className="text-sm text-muted-foreground">None yet. This list starts with your next sign-in.</p> : (
        <ul className="divide-y divide-border/60">{list.map((d) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"><span><b>{d.browser} on {d.os}</b><span className="block text-muted-foreground">Last seen {day(d.last_used_at)}</span></span>
          <StatusBadge tone={d.current ? 'success' : d.signed_in ? 'info' : 'neutral'}>{d.current ? 'This one' : d.signed_in ? 'Signed in' : 'Signed out'}</StatusBadge></li>)}</ul>
      )}
      <div className="mt-3 space-y-3"><Says said={said} /><div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => void others()}>Sign out other devices</Button>
        <Button variant="ghost" onClick={() => void signOut(true).then(() => { window.location.href = '/sign-in/'; })}>Sign out everywhere</Button></div></div>
    </Panel>
  );
}

const PASSWORD_WORDS: Record<string, string> = { locked: 'Too many tries. Wait a while, then try again.', wrong_password: 'Your current password is not right.', wrong_code: 'That code is not right, or it has expired.', same: 'The new password is the same as the old one.', too_short: 'Use at least 10 characters.', too_long: 'Use 72 characters or fewer.', too_common: 'That password is too common. Choose another.', too_personal: 'Do not use AskAlert, your email name or your phone number in it.', no_password: 'This account has no password yet.' };

function Password() {
  const { mfaRequired } = useAdminAuth();
  const [draft, setDraft] = useState({ current: '', next: '', code: '' });
  const [said, setSaid] = useState<Said>(null);
  const [busy, setBusy] = useState(false);
  const change = async () => {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const reply = await accountSecurity(client, { action: 'change_password', current: draft.current, password: draft.next, totp: draft.code.trim() });
    // The old session ended with the others; this one replaces it here.
    if (reply.session) await client.auth.setSession(reply.session);
    setBusy(false);
    setSaid(reply.ok ? { ok: true, text: 'Your password is changed. Every other device is signed out.' } : { ok: false, text: PASSWORD_WORDS[reply.code ?? ''] ?? 'That did not work. Check the three boxes and try again.' });
    if (reply.ok) setDraft({ current: '', next: '', code: '' });
  };
  return (
    <Panel title="Password">
      <form className="max-w-md space-y-3" onSubmit={(event) => { event.preventDefault(); void change(); }}>
        <Input type="password" label="Current password" autoComplete="current-password" value={draft.current} onChange={(event) => setDraft({ ...draft, current: event.target.value })} />
        <Input type="password" label="New password" autoComplete="new-password" hint="At least 10 characters." value={draft.next} onChange={(event) => setDraft({ ...draft, next: event.target.value })} />
        {mfaRequired ? <Input label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value })} /> : null}
        <Says said={said} />
        <Button type="submit" loading={busy} disabled={!draft.current || draft.next.length < 10}>Change password</Button>
      </form>
    </Panel>
  );
}

function TwoFactor() {
  const { pendingMfaFactorId } = useAdminAuth();
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const renew = async () => {
    const client = adminBrowserClient();
    if (!client) return;
    const reply = await accountSecurity(client, { action: 'recovery_new', code: code.trim() });
    setProblem(reply.ok ? null : PASSWORD_WORDS[reply.code ?? ''] ?? 'That code is not right.');
    if (reply.recovery_codes) { setCodes(reply.recovery_codes); setCode(''); }
  };
  return (
    <Panel title="Two-factor" description="Every member of staff needs it. To move to a new phone, ask a super admin to reset it: it is set up again at the next sign-in." actions={<StatusBadge tone={pendingMfaFactorId ? 'success' : 'warning'}>{pendingMfaFactorId ? 'On' : 'Not set up'}</StatusBadge>}>
      {codes ? (
        <div className="space-y-3"><Notice tone="warning">Save these now. They are shown once, and the old ones no longer work.</Notice>
          <ul className="grid max-w-md grid-cols-2 gap-2 font-mono text-sm">{codes.map((c) => <li key={c} className="rounded-lg bg-card-muted px-3 py-2">{c}</li>)}</ul>
          <Button variant="secondary" onClick={() => setCodes(null)}>I have saved them</Button></div>
      ) : pendingMfaFactorId ? (
        <form className="flex max-w-md flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void renew(); }}>
          <div className="min-w-48 flex-1"><Input label="New recovery codes" hint="Type a code from your authenticator app." inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} /></div>
          <Button type="submit" variant="secondary" disabled={code.trim().length !== 6}>Make new codes</Button>
          {problem ? <div className="w-full"><Notice tone="danger">{problem}</Notice></div> : null}
        </form>
      ) : <p className="text-sm text-muted-foreground">You are asked to set it up when you sign in.</p>}
    </Panel>
  );
}

function ThemePanel() {
  const { theme, setTheme } = useTheme();
  return <Panel title="Theme" description="For this browser."><FilterChips label="Theme" value={theme} onChange={setTheme} options={[{ value: 'system', label: 'Like my device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></Panel>;
}

export function StaffProfile() {
  const { settings } = useSecurity();
  const wait = <LoadingRows rows={3} />;
  const sections: PageSection[] = [
    { id: 'profile', label: 'Profile', content: <><StaffPhotoPanel />{settings ? <Details settings={settings} /> : wait}</> },
    { id: 'alerts', label: 'Alerts', content: settings ? <Alerts settings={settings} /> : wait },
    { id: 'security', label: 'Sign-in', content: <><Devices /><TwoFactor /><Password /></> },
    { id: 'theme', label: 'Theme', content: <ThemePanel /> },
  ];
  return <div className="space-y-5"><PageHeader title="My profile and settings" description="Only for your own account." /><SectionTabs label="Profile sections" sections={sections} /></div>;
}
