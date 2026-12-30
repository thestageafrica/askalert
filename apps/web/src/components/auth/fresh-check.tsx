'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { accountSecurity, securityMessage } from '../../lib/auth/account-security';
import { useAuth } from '../../lib/auth/auth-provider';
import { CodeBoxes } from './code-boxes';
import { CodeField } from './code-field';
import { PasswordField } from './password-field';
import { LockGlyph } from './security-icons';

export type Proof = { password: string; email_code: string; totp: string };

export const NO_PROOF: Proof = { password: '', email_code: '', totp: '' };

/** A code from the authenticator, with a recovery code one tap away where the server takes one. */
export function AuthenticatorCode({ value, onChange, recovery: allowRecovery = true, autoFocus = false }: { value: string; onChange: (value: string) => void; recovery?: boolean; autoFocus?: boolean }) {
  const [recovery, setRecovery] = useState(false);
  return (
    <div>
      {recovery ? (
        <CodeField label="Recovery code" value={value} onChange={onChange} recovery />
      ) : (
        <CodeBoxes label="Code from your app" value={value} onChange={onChange} autoFocus={autoFocus} />
      )}
      {allowRecovery ? (
        <button
          type="button"
          className="inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-2"
          onClick={() => {
            onChange('');
            setRecovery(!recovery);
          }}
        >
          {recovery ? 'Use my authenticator app' : 'Use a recovery code'}
        </button>
      ) : null}
    </div>
  );
}

/** What is asked again before money or contact details change. The server checks it. */
export function FreshCheckFields({ value, onChange, heading = true }: { value: Proof; onChange: (value: Proof) => void; heading?: boolean }) {
  const { user } = useAuth();
  const twoFactor = user?.factors?.some((factor) => factor.status === 'verified') ?? false;
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void accountSecurity('status').then((reply) => setHasPassword(reply.has_password !== false));
  }, []);

  const emailCode = async () => {
    const reply = await accountSecurity('email_code');
    setNotice(reply.ok ? 'We emailed you a 6-digit code.' : securityMessage(reply.code));
  };

  return (
    <div className="space-y-3">
      {heading ? (
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <LockGlyph />
          Check it&apos;s you
        </p>
      ) : null}
      {hasPassword === null ? <p role="status" className="min-h-11 text-sm text-muted-foreground">Loading…</p> : null}
      {hasPassword === true ? <PasswordField label="Password" value={value.password} onChange={(password) => onChange({ ...value, password })} /> : null}
      {hasPassword === false ? (
        <>
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => void emailCode()}>
            Email me a code
          </Button>
          <CodeBoxes label="Code from the email" value={value.email_code} onChange={(email_code) => onChange({ ...value, email_code })} />
        </>
      ) : null}
      {twoFactor ? <AuthenticatorCode value={value.totp} onChange={(totp) => onChange({ ...value, totp })} /> : null}
      {notice ? (
        <p role="status" className="text-sm text-foreground">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
