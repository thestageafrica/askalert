'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { isSignInRateLimited, nextSignInAttempts } from '@askalert/db';
import { Button, CodeBoxes, Input, useTurnstile } from '@askalert/ui';
import { AdminAuthShell } from '../../components/admin-auth-shell';
import { useAdminAuth } from '../../lib/admin-auth';
import { ADMIN_SIGNIN_ATTEMPTS_KEY } from '../../lib/admin-session';

const QUIET = 'inline-flex min-h-11 items-center text-sm font-semibold text-navy-900 underline underline-offset-2';
const LOCKED = 'Too many tries';

/** j•••••@example.com: enough for the person to see which account this is. */
function maskedAccount(email: string | null | undefined): string | null {
  const [name, domain] = (email ?? '').split('@');
  return name && domain ? `${name[0]}•••••@${domain}` : null;
}

function StepSubtitle({ line, email }: { line: string; email: string | null | undefined }) {
  const account = maskedAccount(email);
  return (
    <>
      <p>{line}</p>
      {account ? <p className="mt-2 w-fit max-w-full truncate rounded-full bg-navy-900/5 px-3 py-1 text-xs font-semibold text-navy-900">{account}</p> : null}
    </>
  );
}

/** Too many wrong codes. The server decides when it takes one again; the button only lets the person try. */
function LockedOut({ onAgain }: { onAgain: () => void }) {
  return (
    <div role="status" className="space-y-1 rounded-2xl border border-warning bg-warning/10 p-4 text-center text-navy-900">
      <p className="text-sm font-extrabold">Too many wrong codes</p>
      <p className="text-sm">To keep the account safe we take no codes for a while, usually 15 minutes. Then try again.</p>
      <button type="button" className={QUIET} onClick={onAgain}>Try again</button>
    </div>
  );
}

const NEVER_ASKS = <p className="text-center text-xs text-navy-900/65">AskAlert never asks for this code by message.</p>;

function AdminSignInForm() {
  const {
    signInWithPassword,
    supabaseConfigured,
    ready,
    user,
    role,
    mfaChecked,
    mfaRequired,
    mfaVerified,
    pendingMfaFactorId,
    enrollState,
    startMfaEnroll,
    verifyMfaEnroll,
    verifyMfaChallenge,
    verifyRecoveryCode,
    emailCodeNeeded,
    sendEmailCode,
    verifyEmailCode,
    recoveryCodes,
    clearRecoveryCodes,
  } = useAdminAuth();
  const router = useRouter();
  const captcha = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const search = useSearchParams();
  const nextParam = search.get('next');
  const next = nextParam && nextParam.startsWith('/') ? nextParam : '/';
  const idle = search.get('idle') === '1';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<'password' | 'mfa'>('password');
  const [recovery, setRecovery] = useState(false);
  const [saved, setSaved] = useState(false);
  const [sent, setSent] = useState(false);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    // Going on before the check is done would load every page without the second step.
    if (!ready || !user || !role || !mfaChecked) {
      return;
    }
    if (mfaRequired && !mfaVerified) {
      setStep('mfa');
      return;
    }
    if ((!mfaRequired || mfaVerified) && !recoveryCodes) {
      router.replace(next);
    }
  }, [mfaChecked, mfaRequired, mfaVerified, next, ready, recoveryCodes, role, router, user]);

  useEffect(() => {
    if (step === 'mfa' && !emailCodeNeeded && !pendingMfaFactorId && !enrollState) {
      void startMfaEnroll();
    }
  }, [emailCodeNeeded, enrollState, pendingMfaFactorId, startMfaEnroll, step]);

  if (recoveryCodes) {
    return (
      <AdminAuthShell title="Recovery codes" subtitle="Each works once if you lose your authenticator app. You will not see them again.">
        <div className="space-y-4">
          <ul className="grid grid-cols-2 gap-1 font-mono text-sm">
            {recoveryCodes.map((value) => (
              <li key={value}>{value}</li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(recoveryCodes.join('\n'))}>
              Copy
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                const url = URL.createObjectURL(new Blob([`AskAlert recovery codes. Each works once.\n\n${recoveryCodes.join('\n')}\n`], { type: 'text/plain' }));
                const link = document.createElement('a');
                link.href = url;
                link.download = 'recovery-codes.txt';
                link.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download
            </Button>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
            I saved these
          </label>
          <Button className="w-full" disabled={!saved} onClick={clearRecoveryCodes}>
            Finish
          </Button>
        </div>
      </AdminAuthShell>
    );
  }

  const locked = error?.startsWith(LOCKED) === true;
  const typed = (value: string) => {
    setError(null);
    setCode(value);
  };

  if (step === 'mfa' && emailCodeNeeded) {
    const send = (value: string) => {
      if (loading) return;
      setError(null);
      setLoading(true);
      void (sent ? verifyEmailCode(value) : sendEmailCode()).then((result) => {
        setLoading(false);
        setCode('');
        if (result.error) setError(result.error);
        else setSent(true);
      });
    };
    return (
      <AdminAuthShell title="Check it's you" subtitle={<StepSubtitle line={sent ? 'Enter the 6-digit code we emailed you' : 'Your password was right. We will email you a code.'} email={user?.email} />}>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            send(code);
          }}
        >
          {sent ? <CodeBoxes label="6-digit code" hideLabel autoFocus disabled={loading || locked} error={locked ? null : error} value={code} onChange={typed} onComplete={send} /> : error ? <p role="alert" className="text-sm font-semibold">{error}</p> : null}
          <Button type="submit" className="w-full" loading={loading} disabled={locked}>
            {sent ? 'Verify' : 'Email me a code'}
          </Button>
          {locked ? <LockedOut onAgain={() => setError(null)} /> : null}
          {NEVER_ASKS}
        </form>
      </AdminAuthShell>
    );
  }

  if (step === 'mfa') {
    const check = (value: string) => {
      if (loading) return;
      setError(null);
      setLoading(true);
      const run = !pendingMfaFactorId ? verifyMfaEnroll(value) : recovery ? verifyRecoveryCode(value) : verifyMfaChallenge(value);
      void run
        .then(({ error: mfaError }) => {
          setLoading(false);
          if (mfaError) {
            setCode('');
            setError(mfaError);
            return;
          }
          window.localStorage.removeItem(ADMIN_SIGNIN_ATTEMPTS_KEY);
          // The session effect moves on, after any recovery codes are saved.
        })
        .catch(() => {
          setLoading(false);
          setCode('');
          setError('Verification failed. Try again.');
        });
    };
    return (
      <AdminAuthShell
        title={pendingMfaFactorId ? "Check it's you" : 'Set up two-factor'}
        subtitle={<StepSubtitle line={!pendingMfaFactorId ? 'Scan the QR code, then enter the first code to finish setup.' : recovery ? 'Enter one of your recovery codes' : 'Enter the 6-digit code from your authenticator app'} email={user?.email} />}
      >
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            check(code);
          }}
        >
          {enrollState ? (
            <div className="space-y-3 rounded-2xl border border-navy-900/10 bg-navy-900/5 p-3">
              <p className="break-all text-xs font-semibold text-navy-900/75">Authenticator secret (if you cannot scan): {enrollState.secret}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={enrollState.qrCode} alt="Authenticator QR code" className="mx-auto h-44 w-44 rounded-xl bg-surface p-2" />
            </div>
          ) : null}
          {recovery ? (
            <>
              <Input label="Recovery code" autoComplete="off" value={code} onChange={(event) => typed(event.target.value.slice(0, 13))} />
              <p role="alert" className="min-h-6 text-sm font-semibold">{locked ? null : error}</p>
            </>
          ) : (
            <CodeBoxes label="6-digit code" hideLabel autoFocus disabled={loading || locked} error={locked ? null : error} value={code} onChange={typed} onComplete={check} />
          )}
          <Button type="submit" className="w-full" loading={loading} disabled={locked}>
            Verify
          </Button>
          {locked ? <LockedOut onAgain={() => setError(null)} /> : null}
          {pendingMfaFactorId ? (
            <div className="flex flex-wrap items-center justify-center gap-x-6">
              <button
                type="button"
                className={QUIET}
                onClick={() => {
                  setRecovery(!recovery);
                  typed('');
                }}
              >
                {recovery ? 'Use my authenticator app' : 'Use a recovery code'}
              </button>
              <button type="button" className={QUIET} aria-expanded={lost} onClick={() => setLost(!lost)}>
                Lost your device?
              </button>
            </div>
          ) : null}
          {lost ? <p className="rounded-2xl bg-navy-900/5 p-3 text-sm text-navy-900">Use a recovery code. With no codes left, ask another super admin to reset your two-factor in Settings.</p> : null}
          {NEVER_ASKS}
        </form>
      </AdminAuthShell>
    );
  }

  return (
    <AdminAuthShell
      title="Admin sign in"
      subtitle="Invitation-only. No public sign-up."
    >
      <div className="space-y-4">
        {idle ? (
          <p className="rounded-2xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-sm text-navy-900">
            You were signed out after 30 minutes of inactivity.
          </p>
        ) : null}
        {!supabaseConfigured ? (
          <p className="rounded-2xl border border-warning/40 bg-warning/15 px-3 py-2 text-sm text-navy-900">
            Supabase is not configured on this admin deploy. Set{' '}
            <code className="text-xs">NEXT_PUBLIC_USE_SUPABASE</code>, URL and anon key, then redeploy.
          </p>
        ) : null}

        <Input
          label="Work email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Input
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />

        {error ? (
          <p className="rounded-2xl border border-danger/40 bg-danger/15 px-3 py-2 text-sm text-navy-900">
            {error}
          </p>
        ) : null}

        {captcha.widget}

        <Button
          className="w-full"
          loading={loading}
          disabled={!supabaseConfigured}
          onClick={() => {
            setError(null);
            const raw = window.localStorage.getItem(ADMIN_SIGNIN_ATTEMPTS_KEY);
            const attempts = raw ? (JSON.parse(raw) as number[]) : [];
            if (isSignInRateLimited(attempts)) {
              setError('Too many tries. Wait a few minutes.');
              return;
            }
            void captcha
              .run(
                (token) => {
                  // Counted only when something is really sent.
                  window.localStorage.setItem(
                    ADMIN_SIGNIN_ATTEMPTS_KEY,
                    JSON.stringify(nextSignInAttempts(attempts)),
                  );
                  return signInWithPassword(email, password, token);
                },
                () => setLoading(true),
              )
              .then((result) => {
                setLoading(false);
                if (result?.error) {
                  setError(result.error);
                }
                // MFA / redirect handled by session effect.
              })
              .catch(() => {
                setLoading(false);
                setError('Sign in failed. Check your connection and try again.');
              });
          }}
        >
          Continue
        </Button>
      </div>
    </AdminAuthShell>
  );
}

export default function AdminSignInPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-navy-950 text-sm text-surface/70">
          Loading sign in…
        </div>
      }
    >
      <AdminSignInForm />
    </Suspense>
  );
}
