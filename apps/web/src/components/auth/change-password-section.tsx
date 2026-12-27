'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { changePassword, securityMessage } from '../../lib/auth/account-security';
import { CodeField } from './code-field';
import { PasswordField } from './password-field';
import { useAuth } from '../../lib/auth/auth-provider';

export function ChangePasswordSection() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [totp, setTotp] = useState('');
  const { user } = useAuth();
  const twoFactor = user?.factors?.some((factor) => factor.status === 'verified') ?? false;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const save = async () => {
    setNotice(null);
    if (next !== again) {
      setNotice('The two new passwords do not match.');
      return;
    }
    setBusy(true);
    const reply = await changePassword(current, next, totp);
    setTotp('');
    setBusy(false);
    if (!reply.ok) {
      setNotice(securityMessage(reply.code));
      return;
    }
    setCurrent('');
    setNext('');
    setAgain('');
    setNotice('Password changed. Your other devices have been signed out.');
  };

  return (
    <section className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm">
      <h2 className="text-sm font-bold text-foreground">Password</h2>
      <PasswordField label="Current password" value={current} onChange={setCurrent} />
      <PasswordField label="New password" value={next} onChange={setNext} showStrength autoComplete="new-password" />
      <PasswordField label="Confirm new password" value={again} onChange={setAgain} autoComplete="new-password" />
      <p className="text-xs text-muted-foreground">At least 10 characters.</p>
      {twoFactor ? <CodeField label="Code from your app, or a recovery code" value={totp} onChange={setTotp} recovery /> : null}
      {notice ? (
        <p role="status" className="text-sm text-foreground">
          {notice}
        </p>
      ) : null}
      <Button type="button" className="min-h-11" loading={busy} onClick={() => void save()}>
        Change password
      </Button>
    </section>
  );
}
