'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Button, Input, useTurnstile } from '@askalert/ui';
import { AuthShell } from '../../../components/auth/auth-shell';
import { GoogleGlyph, MailGlyph } from '../../../components/auth/auth-icons';
import { PasswordField } from '../../../components/auth/password-field';
import { WhatsAppLogin } from '../../../components/auth/whatsapp-login';
import { recovery } from '../../../lib/auth/account-security';
import { authClient } from '../../../lib/auth/supabase-auth';
import { useAuth } from '../../../lib/auth/auth-provider';
import { checkEmailRoute, clearHandedOffEmail, handedOffEmail } from '../../../lib/auth/email-handoff';
import { safeNextPath, withNext } from '../../../lib/auth/safe-next';

type Busy = 'password' | 'magic' | 'google' | null;

function SignInForm() {
  const { signInWithPassword, signInWithMagicLink, signInWithGoogle } = useAuth();
  const router = useRouter();
  const captcha = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const search = useSearchParams();
  const next = safeNextPath(search.get('next') ?? search.get('returnTo'));

  const [email, setEmail] = useState(handedOffEmail);
  useEffect(clearHandedOffEmail, []);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [withWhatsApp, setWithWhatsApp] = useState(false);

  const onPasswordSignIn = async () => {
    setError(null);
    const result = await captcha.run(
      (token) => signInWithPassword(email.trim(), password, token),
      () => setBusy('password'),
    );
    setBusy(null);
    if (!result) return;
    if (result.error) {
      setError(result.error);
      return;
    }
    router.replace(next);
  };

  const onMagicLink = async () => {
    setError(null);
    if (!email.includes('@')) {
      setError('Enter your email for a magic link.');
      return;
    }
    const result = await captcha.run(
      (token) => signInWithMagicLink(email.trim(), next !== '/app/' ? next : undefined, token),
      () => setBusy('magic'),
    );
    setBusy(null);
    if (!result) return;
    if (result.error) {
      setError(result.error);
      return;
    }
    router.push(checkEmailRoute({ email: email.trim(), kind: 'magiclink', next }));
  };

  const onGoogle = async () => {
    setError(null);
    setBusy('google');
    const result = await signInWithGoogle(next !== '/app/' ? next : undefined);
    if (result.error) {
      setBusy(null);
      setError(result.error);
    }
    // On success the browser navigates away; keep the spinner visible.
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to continue as a buyer. Vendor mode can be added from your account."
      footer={
        <p>
          New here?{' '}
          <Link href={withNext('/auth/sign-up/', next)} className="font-bold text-orange-700 dark:text-orange-400">
            Create an account
          </Link>
        </p>
      }
    >
      <div className="space-y-4">
        <Input
          label="Email or WhatsApp number"
          hint="If your WhatsApp hides your number, use your email."
          type="text"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <PasswordField value={password} onChange={setPassword} />
        {error ? (
          <p className="rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {captcha.widget}
        <Button
          className="w-full"
          loading={busy === 'password'}
          loadingText="Signing in…"
          disabled={busy !== null && busy !== 'password'}
          onClick={() => void onPasswordSignIn()}
        >
          Sign in
        </Button>

        <div className="relative py-1 text-center text-xs font-semibold uppercase tracking-[0.16em] text-navy-900/40">
          <span className="relative z-[1] bg-surface px-3">or</span>
          <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-navy-900/10" aria-hidden />
        </div>

        <Button
          className="w-full justify-center border-navy-900/15 bg-surface text-navy-900 shadow-sm"
          variant="secondary"
          loading={busy === 'magic'}
          loadingText="Sending link…"
          disabled={busy !== null && busy !== 'magic'}
          onClick={() => void onMagicLink()}
        >
          <MailGlyph className="shrink-0" />
          Continue with email link
        </Button>
        {withWhatsApp ? (
          <WhatsAppLogin
            start={() => recovery('wa_start', {})}
            check={async (attempt) => {
              const reply = await recovery('wa_check', { attempt });
              if (reply.session) await authClient()?.auth.setSession(reply.session);
              return reply;
            }}
            onDone={() => router.replace(next)}
          />
        ) : (
          <Button className="w-full justify-center" variant="secondary" disabled={busy !== null} onClick={() => setWithWhatsApp(true)}>
            Sign in with WhatsApp
          </Button>
        )}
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
        <p className="text-center text-sm">
          <Link href="/auth/forgot-password/" className="font-semibold text-orange-700 dark:text-orange-400">
            Forgot password?
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-navy-950" />}>
      <SignInForm />
    </Suspense>
  );
}
