'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { isSignInRateLimited, nextSignInAttempts } from '@askalert/db';
import { Button, Input, useTurnstile } from '@askalert/ui';
import { AdminAuthShell } from '../../components/admin-auth-shell';
import { useAdminAuth } from '../../lib/admin-auth';
import { ADMIN_SIGNIN_ATTEMPTS_KEY } from '../../lib/admin-session';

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

  if (step === 'mfa' && emailCodeNeeded) {
    return (
      <AdminAuthShell title="Check it is you" subtitle={sent ? 'Enter the 6-digit code we emailed you.' : 'Your password was right. We will email you a code.'}>
        <div className="space-y-4">
          {sent ? (
            <Input label="Code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
          ) : null}
          {error ? <p className="rounded-2xl border border-danger/40 bg-danger/15 px-3 py-2 text-sm text-navy-900">{error}</p> : null}
          <Button
            className="w-full"
            loading={loading}
            onClick={() => {
              setError(null);
              setLoading(true);
              void (sent ? verifyEmailCode(code) : sendEmailCode()).then((result) => {
                setLoading(false);
                setCode('');
                if (result.error) setError(result.error);
                else setSent(true);
              });
            }}
          >
            {sent ? 'Continue' : 'Email me a code'}
          </Button>
        </div>
      </AdminAuthShell>
    );
  }

  return (
    <AdminAuthShell
      title={step === 'password' ? 'Admin sign in' : 'Two-factor authentication'}
      subtitle={
        step === 'password'
          ? 'Invitation-only. No public sign-up.'
          : pendingMfaFactorId
            ? 'Enter the 6-digit code from your authenticator app.'
            : 'Scan the QR code, then enter the first code to finish setup.'
      }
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

        {step === 'password' ? (
          <>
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
          </>
        ) : (
          <>
            {enrollState ? (
              <div className="space-y-3 rounded-2xl border border-border bg-card-muted/50 p-3">
                <p className="text-xs font-semibold text-muted-foreground">
                  Authenticator secret (if you cannot scan): {enrollState.secret}
                </p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={enrollState.qrCode}
                  alt="Authenticator QR code"
                  className="mx-auto h-44 w-44 rounded-xl bg-surface p-2"
                />
              </div>
            ) : null}
            <Input
              label={recovery ? 'Recovery code' : 'Authenticator code'}
              inputMode={recovery ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(recovery ? event.target.value.slice(0, 13) : event.target.value.replace(/\D/g, '').slice(0, 6))}
            />
            {pendingMfaFactorId ? (
              <button
                type="button"
                className="min-h-11 text-sm font-semibold underline underline-offset-2"
                onClick={() => {
                  setRecovery(!recovery);
                  setCode('');
                }}
              >
                {recovery ? 'Use my authenticator app' : 'Use a recovery code'}
              </button>
            ) : null}
          </>
        )}

        {error ? (
          <p className="rounded-2xl border border-danger/40 bg-danger/15 px-3 py-2 text-sm text-navy-900">
            {error}
          </p>
        ) : null}

        {step === 'password' ? captcha.widget : null}

        <Button
          className="w-full"
          loading={loading}
          disabled={!supabaseConfigured}
          onClick={() => {
            setError(null);
            if (step === 'password') {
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
              return;
            }
            setLoading(true);
            const run = !pendingMfaFactorId ? verifyMfaEnroll(code) : recovery ? verifyRecoveryCode(code) : verifyMfaChallenge(code);
            void run
              .then(({ error: mfaError }) => {
                setLoading(false);
                if (mfaError) {
                  setError(mfaError);
                  return;
                }
                window.localStorage.removeItem(ADMIN_SIGNIN_ATTEMPTS_KEY);
                // The session effect moves on, after any recovery codes are saved.
              })
              .catch(() => {
                setLoading(false);
                setError('Verification failed. Try again.');
              });
          }}
        >
          {step === 'password' ? 'Continue' : 'Verify and enter'}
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
