'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@askalert/ui';
import { changePassword, securityMessage } from '../../lib/auth/account-security';
import { useAuth } from '../../lib/auth/auth-provider';
import { AuthenticatorCode } from './fresh-check';
import { PasswordField } from './password-field';
import { SecurityCard } from './security-card';
import { StepUpDialog } from './step-up-dialog';

export function ChangePasswordSection({ hasPassword }: { hasPassword: boolean | null }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [totp, setTotp] = useState('');
  const { user } = useAuth();
  const twoFactor = user?.factors?.some((factor) => factor.status === 'verified') ?? false;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setNotice(null);
    const reply = await changePassword(current, next, totp);
    setTotp('');
    setBusy(false);
    if (!reply.ok) {
      setNotice(securityMessage(reply.code));
      return;
    }
    setAsking(false);
    setOpen(false);
    setCurrent('');
    setNext('');
    setAgain('');
    setNotice('Password changed. Your other devices have been signed out.');
  };

  const submit = () => {
    setNotice(null);
    if (next !== again) setNotice('The two new passwords do not match.');
    else if (twoFactor) setAsking(true);
    else void save();
  };

  return (
    <SecurityCard
      title="Password"
      description={hasPassword === false ? 'No password yet. Use "Forgot password?" on the sign-in screen to set one.' : 'Sign in with a password of at least 10 characters.'}
      status={hasPassword === null ? undefined : hasPassword ? { text: 'Set', tone: 'done' } : { text: 'Not set', tone: 'todo' }}
      loading={hasPassword === null}
      notice={asking ? null : notice}
      actions={
        hasPassword && !open ? (
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => setOpen(true)}>
            Change password
          </Button>
        ) : hasPassword === false ? (
          <Link href="/auth/forgot-password/" className="inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-2">
            Set a password
          </Link>
        ) : null
      }
    >
      {open ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <PasswordField label="Current password" value={current} onChange={setCurrent} />
          <PasswordField label="New password" value={next} onChange={setNext} showStrength autoComplete="new-password" />
          <PasswordField label="Confirm new password" value={again} onChange={setAgain} autoComplete="new-password" />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="min-h-11" loading={busy && !asking}>
              Change password
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
      <StepUpDialog
        open={asking}
        onClose={() => {
          setAsking(false);
          setTotp('');
          setNotice(null);
        }}
        intro="Changing your password signs your other devices out."
        confirmLabel="Change password"
        busy={busy}
        notice={notice}
        onConfirm={() => void save()}
      >
        <AuthenticatorCode value={totp} onChange={setTotp} autoFocus />
      </StepUpDialog>
    </SecurityCard>
  );
}
