'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { requiredConsentsGranted, scorePassword } from '@askalert/db';
import { Button, Input, useTurnstile } from '@askalert/ui';
import { ExistingAccountNotice, ResentNotice } from '../../../components/auth/account-notices';
import { AuthShell } from '../../../components/auth/auth-shell';
import { GoogleGlyph } from '../../../components/auth/auth-icons';
import { ConsentFields, defaultConsentState } from '../../../components/auth/consent-fields';
import { PasswordField } from '../../../components/auth/password-field';
import { useReferralCode } from '../../../components/auth/referral-code-field';
import { useAuth } from '../../../lib/auth/auth-provider';
import { checkEmailRoute, handOffEmail } from '../../../lib/auth/email-handoff';
import { phoneHintError } from '../../../lib/auth/phone';
import { safeNextPath, withNext } from '../../../lib/auth/safe-next';
import { keepTicket, signUpSide } from '../../../lib/plug/referral-code';

type Busy = 'signup' | 'google' | null;

function SignUpForm() {
  const { signUp, signInWithGoogle } = useAuth();
  const router = useRouter();
  const next = safeNextPath(useSearchParams().get('next'));
  const captcha = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const referral = useReferralCode(signUpSide(next));
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [consents, setConsents] = useState(defaultConsentState);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<'exists' | 'resent' | null>(null);

  const goWithEmail = (path: string) => {
    handOffEmail(email.trim());
    router.push(path === '/auth/sign-in/' ? withNext(path, next) : path);
  };

  const onSubmit = async () => {
    setError(null);
    setNotice(null);
    if (!displayName.trim()) {
      setError('Add your name.');
      return;
    }
    const phoneError = phoneHintError(phone);
    if (phoneError) {
      setError(phoneError);
      return;
    }
    if (!scorePassword(password).ok) {
      setError('Choose a stronger password.');
      return;
    }
    if (!requiredConsentsGranted(consents)) {
      setError('Accept the Terms and Privacy Policy to continue.');
      return;
    }
    setBusy('signup');
    const plugTicket = await referral.ticket();
    setBusy(null);
    const result = await captcha.run(
      (captchaToken) =>
        signUp({
          email: email.trim(),
          password,
          displayName: displayName.trim(),
          phone,
          consents,
          next,
          captchaToken,
          plugTicket,
        }),
      () => setBusy('signup'),
    );
    setBusy(null);
    if (!result) return;
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.outcome === 'exists' || result.outcome === 'resent') {
      setNotice(result.outcome);
      return;
    }
    if (result.signedIn) {
      router.replace(next);
      return;
    }
    router.push(checkEmailRoute({ email: email.trim(), kind: 'signup', next }));
  };

  const onGoogle = async () => {
    setError(null);
    setBusy('google');
    keepTicket(await referral.ticket());
    const result = await signInWithGoogle(next !== '/app/' ? next : undefined);
    if (result.error) {
      setBusy(null);
      setError(result.error);
    }
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Continue as a buyer. You can become a vendor later from the same account."
      footer={
        <p>
          Already have an account?{' '}
          <Link href={withNext('/auth/sign-in/', next)} className="font-bold text-orange-700 dark:text-orange-400">
            Sign in
          </Link>
        </p>
      }
    >
      <div className="space-y-4">
        <Input
          label="Display name"
          autoComplete="name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
        />
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setNotice(null);
          }}
        />
        <Input
          label="WhatsApp number"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          hint="Nigeria default (+234). We will ask you to verify on WhatsApp when that channel is live."
        />
        <PasswordField
          value={password}
          onChange={setPassword}
          showStrength
          autoComplete="new-password"
        />
        {referral.field}
        <ConsentFields value={consents} onChange={setConsents} />
        {error ? (
          <p className="rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {notice === 'exists' ? (
          <ExistingAccountNotice
            onSignIn={() => goWithEmail('/auth/sign-in/')}
            onResetPassword={() => goWithEmail('/auth/forgot-password/')}
          />
        ) : null}
        {notice === 'resent' ? <ResentNotice /> : null}
        {captcha.widget}
        <Button
          className="w-full"
          loading={busy === 'signup'}
          loadingText="Creating account…"
          disabled={busy !== null && busy !== 'signup'}
          onClick={() => void onSubmit()}
        >
          Continue as buyer
        </Button>

        <div className="relative py-1 text-center text-xs font-semibold uppercase tracking-[0.16em] text-navy-900/40">
          <span className="relative z-[1] bg-surface px-3">or</span>
          <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-navy-900/10" aria-hidden />
        </div>

        <Button
          className="w-full justify-center border-navy-900/15 bg-surface text-navy-900 shadow-sm"
          variant="secondary"
          loading={busy === 'google'}
          loadingText="Opening Google…"
          disabled={busy !== null && busy !== 'google'}
          onClick={() => void onGoogle()}
        >
          <GoogleGlyph className="shrink-0" />
          Continue with Google
        </Button>
        <p className="text-xs text-muted-foreground">
          Phone stays unverified for now. You will see “Verify your WhatsApp number” as a pending
          step after sign-in.
        </p>
      </div>
    </AuthShell>
  );
}

export default function SignUpPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-navy-950" />}>
      <SignUpForm />
    </Suspense>
  );
}
