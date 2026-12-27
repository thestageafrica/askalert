'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { accountSecurity, securityMessage } from '../../lib/auth/account-security';
import { startEnrolment, turnOffTwoFactor, twoFactorState, verifyCode, type Enrolment } from '../../lib/auth/account-mfa';
import { CodeField } from './code-field';
import { RecoveryCodes } from './recovery-codes';
import { PasswordField } from './password-field';

export function TwoFactorSection() {
  const [on, setOn] = useState<boolean | null>(null);
  const [hasPassword, setHasPassword] = useState(true);
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [renewing, setRenewing] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void twoFactorState().then((state) => setOn(state?.on ?? null));
    void accountSecurity('status').then((reply) => setHasPassword(reply.has_password !== false));
  }, []);

  const run = async (work: () => Promise<void>) => {
    setNotice(null);
    setBusy(true);
    await work();
    setBusy(false);
  };

  const start = () =>
    run(async () => {
      const made = await startEnrolment();
      if (made) setEnrolment(made);
      else setNotice(securityMessage(undefined));
    });

  const confirm = () =>
    run(async () => {
      const reply = await verifyCode(code);
      setCode('');
      if (!reply.ok) {
        setNotice(securityMessage(reply.code));
        return;
      }
      setEnrolment(null);
      setCodes(reply.recovery_codes ?? null);
      setOn(true);
      setNotice('Two-factor authentication is on.');
    });

  const turnOff = () =>
    run(async () => {
      const reply = await turnOffTwoFactor({ password, email_code: emailCode, totp: code });
      setCode('');
      if (!reply.ok) {
        setNotice(securityMessage(reply.code));
        return;
      }
      setPassword('');
      setEmailCode('');
      setTurningOff(false);
      setOn(false);
      setNotice('Two-factor authentication is off.');
    });

  const renew = () =>
    run(async () => {
      const reply = await verifyCode(code, 'recovery_new');
      setCode('');
      if (!reply.ok) {
        setNotice(securityMessage(reply.code));
        return;
      }
      setRenewing(false);
      setCodes(reply.recovery_codes ?? null);
    });

  return (
    <section id="two-factor" className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-sm">
      <h2 className="text-sm font-bold text-foreground">Two-factor</h2>
      <p className="text-sm text-muted-foreground">
        {on ? 'On. You are asked for a code from your authenticator app when you sign in.' : 'Ask for a code from an authenticator app when you sign in.'}
      </p>
      {on === false && !enrolment ? (
        <Button type="button" className="min-h-11" loading={busy} onClick={() => void start()}>
          Turn on
        </Button>
      ) : null}
      {enrolment ? (
        <div className="space-y-3">
          <p className="text-sm text-foreground">Scan this with your authenticator app, or type the setup key.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, never fetched */}
          <img src={enrolment.qr} alt="QR code for your authenticator app" width={192} height={192} className="rounded-lg bg-white p-2" />
          <p className="break-all font-mono text-sm text-foreground">{enrolment.secret}</p>
          <CodeField label="Code from your app" value={code} onChange={setCode} />
          <Button type="button" className="min-h-11" loading={busy} onClick={() => void confirm()}>
            Confirm code
          </Button>
        </div>
      ) : null}
      {codes ? <RecoveryCodes codes={codes} onSaved={() => setCodes(null)} /> : null}
      {on && !codes && !turningOff && !renewing ? (
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => setRenewing(true)}>
          Create new codes
        </Button>
      ) : null}
      {on && renewing ? (
        <div className="space-y-3">
          <p className="text-sm text-foreground">Your old codes will stop working.</p>
          <CodeField label="Code from your app" value={code} onChange={setCode} />
          <Button type="button" className="min-h-11" loading={busy} onClick={() => void renew()}>
            Create new codes
          </Button>
        </div>
      ) : null}
      {on && !codes && !turningOff && !renewing ? (
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => setTurningOff(true)}>
          Turn off
        </Button>
      ) : null}
      {on && turningOff ? (
        <div className="space-y-3">
          {hasPassword ? (
            <PasswordField label="Password" value={password} onChange={setPassword} />
          ) : (
            <>
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => void run(async () => {
                const reply = await accountSecurity('email_code');
                setNotice(reply.ok ? 'We emailed you a 6-digit code.' : securityMessage(reply.code));
              })}>
                Email me a code
              </Button>
              <CodeField label="Code from the email" value={emailCode} onChange={setEmailCode} />
            </>
          )}
          <CodeField label="Code from your app, or a recovery code" value={code} onChange={setCode} recovery />
          <Button type="button" className="min-h-11" loading={busy} onClick={() => void turnOff()}>
            Turn off two-factor
          </Button>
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
