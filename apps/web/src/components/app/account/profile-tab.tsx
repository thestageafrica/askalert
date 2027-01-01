'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { useModeAvatar } from '../../../lib/app/use-mode-avatar';
import { useAuth } from '../../../lib/auth/auth-provider';
import { useMode } from '../../../lib/auth/mode-provider';
import { callPhoneRpc, maskPhoneE164 } from '../../../lib/auth/phone';
import { authClient } from '../../../lib/auth/supabase-auth';
import { ConfirmNumberChange } from '../../auth/confirm-number-change';
import { WhatsAppVerifyCard } from '../../auth/whatsapp-verify-card';
import { LateCodeCard } from '../late-code-card';
import { MyIdChip } from '../my-id';
import { PhotoUpload } from '../photo-upload';
import { PANEL, Row, RowCard, StatusChip, SwitchButton } from '../settings-parts';

type Saved = { error?: string };

async function saveBuyerName(userId: string | undefined, name: string): Promise<Saved> {
  const client = authClient();
  if (!client || !userId) return { error: 'Sign in to change your name.' };
  const { error } = await (client as unknown as {
    from: (t: string) => { update: (d: { display_name: string }) => { eq: (c: string, v: string) => Promise<{ error: unknown }> } };
  }).from('profiles').update({ display_name: name }).eq('id', userId);
  return error ? { error: 'Could not save your name. Try again.' } : {};
}

/** The name, with its own small form. It says "Name updated" only after the server has saved it. */
function NameLine({ name, onSave }: { name: string; onSave: (name: string) => Promise<Saved> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);
  const save = async () => {
    const next = value.trim();
    if (!next) return;
    setBusy(true);
    setNotice(null);
    const result = await onSave(next);
    setBusy(false);
    setNotice(result.error ?? 'Name updated.');
    if (!result.error) setEditing(false);
  };
  return (
    <>
      {editing ? (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Input ref={input} label="Display name" value={value} onChange={(event) => setValue(event.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" className="min-h-11 flex-1" loading={busy}>Save</Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => { setEditing(false); setNotice(null); }}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 break-words text-base font-extrabold text-foreground">{name || 'No name set'}</p>
          <button type="button" aria-label="Edit your name" onClick={() => { setValue(name); setNotice(null); setEditing(true); }}
            className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-1 text-sm font-bold text-orange-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Edit</button>
        </div>
      )}
      {notice ? <p role="status" className="text-xs font-semibold text-foreground">{notice}</p> : null}
    </>
  );
}

/** Lead alerts on WhatsApp, as saved on the server. Until it has answered, the switch cannot be used. */
function LeadAlertsRow() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    void callPhoneRpc<{ vendor_linked?: boolean; vendor_alerts_paused?: boolean }>(client, 'phone_verification_status').then(({ data }) => {
      // With no link to a WhatsApp number there is nowhere to send an alert, so that is off.
      if (data) setOn(data.vendor_linked === true && data.vendor_alerts_paused !== true);
    });
  }, []);
  const change = async (next: boolean) => {
    const client = authClient();
    if (!client) return;
    setBusy(true);
    setNotice(null);
    const { error } = await callPhoneRpc(client, 'set_vendor_whatsapp_alerts', { p_enabled: next });
    setBusy(false);
    if (error) setNotice('Could not save. Try again.');
    else setOn(next);
  };
  return (
    <Row icon="leads" label="Lead alerts on WhatsApp" note={notice ?? (on === null ? 'Checking…' : on ? 'On. They go to your verified number.' : 'Off. New leads still show in the app.')}>
      <SwitchButton checked={on === true} label="Lead alerts on WhatsApp" disabled={on === null || busy} onChange={(next) => void change(next)} />
    </Row>
  );
}

export function ProfileTab({ audience, profileName, onSaveProfileName }: {
  audience: 'buyer' | 'vendor'; profileName?: string | null; onSaveProfileName?: (name: string) => Promise<Saved>;
}) {
  const { profile, user, roles, refreshAccount, signOut, supabaseConfigured } = useAuth();
  const { vendorCta, switchTo } = useMode();
  const { photoUrl, setPhotoUrl } = useModeAvatar(audience);
  const [changing, setChanging] = useState<'no' | 'confirm' | 'verify'>('no');
  const verified = Boolean(profile?.phoneVerifiedAt);
  const number = verified ? maskPhoneE164(profile?.phoneE164) ?? 'WhatsApp username account' : null;
  const name = (audience === 'vendor' ? profileName : profile?.displayName) || user?.email || '';
  const save = async (next: string): Promise<Saved> => {
    if (onSaveProfileName) return onSaveProfileName(next);
    const saved = await saveBuyerName(user?.id, next);
    if (!saved.error) await refreshAccount();
    return saved;
  };

  return (
    <>
      <section aria-label="Your profile" className={`${PANEL} p-4`}>
        <PhotoUpload mode={audience} currentUrl={photoUrl} onApproved={setPhotoUrl} look="badge">
          <NameLine name={name} onSave={save} />
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {number ? <><span>{number}</span><StatusChip tone="good">Verified</StatusChip></> : 'No WhatsApp number yet'}
          </p>
          <MyIdChip />
        </PhotoUpload>
      </section>

      <RowCard label="Account">
        {!supabaseConfigured ? null : changing === 'no' && verified ? (
          <Row icon="chat" label="WhatsApp number" note={number} chip={<StatusChip tone="good">Verified</StatusChip>} action="Change" onClick={() => setChanging('confirm')} />
        ) : (
          <li className="p-3.5">
            {changing === 'confirm' ? (
              <ConfirmNumberChange onConfirmed={() => setChanging('verify')} onCancel={() => setChanging('no')} />
            ) : (
              <WhatsAppVerifyCard initialPhone={changing === 'verify' ? '' : profile?.phoneE164} isChangeFlow={changing === 'verify'}
                onVerified={() => { setChanging('no'); void refreshAccount(); }} onCancel={changing === 'verify' ? () => setChanging('no') : undefined} />
            )}
          </li>
        )}
        {roles.some((r) => r.role === 'vendor') && verified ? <LeadAlertsRow /> : null}
        {audience === 'vendor' ? null : vendorCta.kind === 'enter'
          ? <Row icon="store" label="Switch to vendor" note="Your leads, bookings and earnings" onClick={() => switchTo('vendor')} />
          : <Row icon="store" label={vendorCta.label} note={vendorCta.kind === 'pending' ? 'See where your application is' : 'Offer a service and get matched buyers'} href={vendorCta.href} />}
        {supabaseConfigured ? <Row icon="signout" label="Sign out everywhere" note="On every phone and browser" onClick={() => void signOut(true)} /> : null}
      </RowCard>
      {supabaseConfigured ? <LateCodeCard /> : null}
      <p className="px-1 text-xs leading-relaxed text-muted-foreground">
        Lost your SIM or got a recycled number? Email{' '}
        <a href="mailto:support@askalert.com" className="font-semibold text-foreground underline underline-offset-2">support@askalert.com</a>{' '}
        for number recovery after identity confirmation.
      </p>
    </>
  );
}
