'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@askalert/ui';
import { securityMessage } from '../../lib/auth/account-security';
import { useRecoveryCode as spendRecoveryCode, verifyCode } from '../../lib/auth/account-mfa';
import { CodeField } from './code-field';

export function TwoFactorChallenge({ onPassed, onSignOut }: { onPassed: () => void; onSignOut: () => void }) {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async () => {
    setNotice(null);
    setBusy(true);
    const reply = recovery ? await spendRecoveryCode(code) : await verifyCode(code);
    setBusy(false);
    setCode('');
    if (reply.ok) onPassed();
    else setNotice(securityMessage(reply.code));
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-4">
      <h1 className="text-2xl font-extrabold text-foreground">Two-factor code</h1>
      <p className="text-sm text-muted-foreground">
        {recovery ? 'Enter one of your recovery codes.' : 'Enter the 6-digit code from your authenticator app.'}
      </p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <CodeField label={recovery ? 'Recovery code' : 'Code'} value={code} onChange={setCode} recovery={recovery} />
        {notice ? (
          <p role="alert" className="text-sm text-foreground">
            {notice}
          </p>
        ) : null}
        <Button type="submit" className="min-h-11 w-full" loading={busy}>
          Continue
        </Button>
      </form>
      <button
        type="button"
        className="min-h-11 text-sm font-semibold text-foreground underline underline-offset-2"
        onClick={() => {
          setRecovery(!recovery);
          setCode('');
          setNotice(null);
        }}
      >
        {recovery ? 'Use my authenticator app' : 'Use a recovery code'}
      </button>
      <p className="text-center text-sm text-muted-foreground">
        Lost your app and your codes?{' '}
        <Link href="/contact/" className="font-semibold underline underline-offset-2">
          Contact support
        </Link>
      </p>
      <button type="button" className="min-h-11 text-sm text-muted-foreground underline underline-offset-2" onClick={onSignOut}>
        Sign out
      </button>
    </main>
  );
}
