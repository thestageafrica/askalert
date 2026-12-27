'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { accountSecurity, securityMessage } from '../../lib/auth/account-security';
import { useAuth } from '../../lib/auth/auth-provider';
import { CodeField } from './code-field';
import { PasswordField } from './password-field';

export type Proof = { password: string; email_code: string; totp: string };

export const NO_PROOF: Proof = { password: '', email_code: '', totp: '' };

/** What is asked again before money or contact details change. The server checks it. */
export function FreshCheckFields({ value, onChange }: { value: Proof; onChange: (value: Proof) => void }) {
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
      {hasPassword === true ? <PasswordField label="Password" value={value.password} onChange={(password) => onChange({ ...value, password })} /> : null}
      {hasPassword === false ? (
        <>
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => void emailCode()}>
            Email me a code
          </Button>
          <CodeField label="Code from the email" value={value.email_code} onChange={(email_code) => onChange({ ...value, email_code })} />
        </>
      ) : null}
      {twoFactor ? (
        <CodeField label="Code from your app, or a recovery code" value={value.totp} onChange={(totp) => onChange({ ...value, totp })} recovery />
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-foreground">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
