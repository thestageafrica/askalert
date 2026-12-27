'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@askalert/ui';
import { accountSecurity, deviceId, securityMessage } from '../../lib/auth/account-security';
import { passSecondStep } from '../../lib/auth/account-mfa';
import { CodeField } from './code-field';
import { RememberDevice } from './remember-device';
import { WhatsAppLogin } from './whatsapp-login';

type Way = 'totp' | 'recovery' | 'email' | 'whatsapp';

export function TwoFactorChallenge({ need, whatsapp, onPassed, onSignOut }: { need: 'totp' | 'code' | 'frozen'; whatsapp?: boolean; onPassed: () => void; onSignOut: () => void }) {
  const [way, setWay] = useState<Way | null>(need === 'totp' ? 'totp' : null);
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const sendEmail = async () => {
    setNotice(null);
    setBusy(true);
    const reply = await accountSecurity('code_send', { device: deviceId() });
    setBusy(false);
    if (reply.ok) setWay('email');
    else setNotice(securityMessage(reply.code));
  };

  const submit = async () => {
    setNotice(null);
    setBusy(true);
    const reply = await passSecondStep(way === 'totp' ? 'mfa_verify' : way === 'recovery' ? 'recovery_verify' : 'code_verify', code, remember);
    setBusy(false);
    setCode('');
    if (reply.ok) onPassed();
    else setNotice(securityMessage(reply.code));
  };

  if (need === 'frozen') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-4">
        <h1 className="text-2xl font-extrabold text-foreground">Account frozen</h1>
        <p className="text-sm text-foreground">Sign-in is frozen on this account. Contact support; we will check it is you.</p>
        <Link href="/contact/" className="font-semibold underline underline-offset-2">
          Contact support
        </Link>
        <button type="button" className="min-h-11 text-sm text-muted-foreground underline underline-offset-2" onClick={onSignOut}>
          Sign out
        </button>
      </main>
    );
  }

  const title = need === 'totp' ? 'Two-factor code' : 'Check it is you';

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-4">
      <h1 className="text-2xl font-extrabold text-foreground">{title}</h1>
      <p className="text-sm text-muted-foreground">
        {way === 'recovery'
          ? 'Enter one of your recovery codes.'
          : way === 'totp'
            ? 'Enter the 6-digit code from your authenticator app.'
            : way === 'email'
              ? 'Enter the 6-digit code we emailed you. It works for 10 minutes.'
              : way === 'whatsapp'
                ? 'Confirm on WhatsApp.'
                : 'Your password was right. Choose how to get a code.'}
      </p>
      {notice ? (
        <p role="alert" className="text-sm text-foreground">
          {notice}
        </p>
      ) : null}
      {way === null ? (
        <>
          <Button type="button" className="min-h-11 w-full" loading={busy} onClick={() => void sendEmail()}>
            Email me a code
          </Button>
          {whatsapp ? (
            <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={() => setWay('whatsapp')}>
              Use WhatsApp
            </Button>
          ) : null}
        </>
      ) : way === 'whatsapp' ? (
        <>
          <RememberDevice checked={remember} onChange={setRemember} />
          <WhatsAppLogin
            start={() => accountSecurity('wa_start')}
            check={(attempt) => accountSecurity('wa_check', { attempt, device: deviceId(), remember })}
            onDone={onPassed}
          />
          <button type="button" className="min-h-11 text-sm font-semibold text-foreground underline underline-offset-2" onClick={() => setWay(null)}>
            Use email instead
          </button>
        </>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <CodeField label={way === 'recovery' ? 'Recovery code' : 'Code'} value={code} onChange={setCode} recovery={way === 'recovery'} />
          <RememberDevice checked={remember} onChange={setRemember} />
          <Button type="submit" className="min-h-11 w-full" loading={busy}>
            Continue
          </Button>
        </form>
      )}
      {way === 'email' ? (
        <button type="button" className="min-h-11 text-sm font-semibold text-foreground underline underline-offset-2" onClick={() => void sendEmail()}>
          Send another code
        </button>
      ) : null}
      {need === 'totp' ? (
        <>
          <button
            type="button"
            className="min-h-11 text-sm font-semibold text-foreground underline underline-offset-2"
            onClick={() => {
              setWay(way === 'recovery' ? 'totp' : 'recovery');
              setCode('');
              setNotice(null);
            }}
          >
            {way === 'recovery' ? 'Use my authenticator app' : 'Use a recovery code'}
          </button>
          <p className="text-center text-sm text-muted-foreground">
            Lost your app and your codes?{' '}
            <Link href="/contact/" className="font-semibold underline underline-offset-2">
              Contact support
            </Link>
          </p>
        </>
      ) : null}
      <button type="button" className="min-h-11 text-sm text-muted-foreground underline underline-offset-2" onClick={onSignOut}>
        Sign out
      </button>
    </main>
  );
}
