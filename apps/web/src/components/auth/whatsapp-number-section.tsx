'use client';

import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { accountSecurity, lastFour, securityMessage } from '../../lib/auth/account-security';
import { useAuth } from '../../lib/auth/auth-provider';
import { PasswordField } from './password-field';

/** The number, last four digits only, and the way to take it off the account. */
export function WhatsAppNumberSection() {
  const { profile, refreshAccount } = useAuth();
  const [open, setOpen] = useState(false);
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void accountSecurity('status').then((reply) => setHasPassword(reply.has_password ?? null));
  }, [open]);

  const run = async (action: 'email_code' | 'remove_number') => {
    setBusy(true);
    setNotice(null);
    const reply = await accountSecurity(action, { password, code });
    setBusy(false);
    if (!reply.ok) {
      setNotice(securityMessage(reply.code));
      return;
    }
    if (action === 'email_code') {
      setNotice('We emailed you a 6-digit code.');
      return;
    }
    setOpen(false);
    setPassword('');
    setCode('');
    setNotice('Your WhatsApp number was removed.');
    await refreshAccount();
  };

  return (
    <section className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm">
      <h2 className="text-sm font-bold text-foreground">WhatsApp number</h2>
      {profile?.phoneVerifiedAt ? (
        <p className="text-sm font-extrabold text-foreground">{lastFour(profile.phoneE164)}</p>
      ) : (
        <p className="text-sm text-muted-foreground">No verified WhatsApp number on this account.</p>
      )}
      {profile?.phoneVerifiedAt && !open ? (
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => setOpen(true)}>
          Remove WhatsApp number
        </Button>
      ) : null}
      {open && hasPassword !== null ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            You will stop getting AskAlert messages on this number. Your requests stay on your account.
          </p>
          {hasPassword ? (
            <PasswordField value={password} onChange={setPassword} />
          ) : (
            <>
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => void run('email_code')}>
                Email me a code
              </Button>
              <Input label="Code from the email" inputMode="numeric" value={code} onChange={(event) => setCode(event.target.value)} />
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" loading={busy} onClick={() => void run('remove_number')}>
              Remove number
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-foreground">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
