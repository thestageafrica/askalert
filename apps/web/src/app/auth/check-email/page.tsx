'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Button, useTurnstile } from '@askalert/ui';
import { AuthShell } from '../../../components/auth/auth-shell';
import { ChannelLink } from '../../../components/public/channel-link';
import { MailGlyph } from '../../../components/auth/auth-icons';
import { useAuth } from '../../../lib/auth/auth-provider';
import { readCheckEmail, type CheckEmailState } from '../../../lib/auth/email-handoff';
import {
  formatCooldown,
  markResendSent,
  resendCooldownRemaining,
} from '../../../lib/auth/resend-cooldown';

function CheckEmailBody({ email, kind, next }: CheckEmailState) {
  const { resendAuthEmail } = useAuth();
  const captcha = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

  const [remainingMs, setRemainingMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tick = () => setRemainingMs(resendCooldownRemaining(email));
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [email]);

  const subtitle = useMemo(() => {
    if (kind === 'recovery') {
      return 'We sent a reset link. Open it on this device to choose a new password.';
    }
    if (kind === 'magiclink') {
      return 'We sent a magic link. Open it on this device to finish signing in.';
    }
    return 'We sent a confirmation link. Open it on this device to activate your account.';
  }, [kind]);

  const onResend = async () => {
    setError(null);
    setMessage(null);
    if (resendCooldownRemaining(email) > 0) {
      return;
    }
    const result = await captcha.run(
      (captchaToken) => resendAuthEmail({ email, kind, next, captchaToken }),
      () => setLoading(true),
    );
    setLoading(false);
    if (!result) return;
    if (result.error) {
      setError(result.error);
      return;
    }
    markResendSent(email);
    setRemainingMs(resendCooldownRemaining(email));
    setMessage('Another email is on the way. Check inbox and spam.');
  };

  const coolingDown = remainingMs > 0;

  return (
    <AuthShell
      title="Check your email"
      subtitle={subtitle}
      footer={
        <Link href="/auth/sign-in/" className="font-bold text-orange-700 dark:text-orange-400">
          Back to sign in
        </Link>
      }
    >
      <div className="space-y-4">
        <div className="rounded-[1.5rem] border border-orange-500/25 bg-orange-500/10 px-4 py-5 text-sm text-foreground">
          <p className="font-semibold">Inbox tip</p>
          <p className="mt-2 text-muted-foreground">
            Look for a message to <span className="font-semibold text-navy-900">{email}</span>.{' '}
            If it is not there, check spam. The link expires for your safety.
          </p>
        </div>

        {message ? (
          <p className="rounded-2xl border border-success/30 bg-success/10 px-3 py-2 text-sm text-navy-900">
            {message}
          </p>
        ) : null}
        {error ? (
          <p className="rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}

        {captcha.widget}
        <Button
          className="w-full justify-center border-navy-900/15 bg-surface text-navy-900 shadow-sm"
          variant="secondary"
          loading={loading}
          loadingText="Sending…"
          disabled={coolingDown}
          onClick={() => void onResend()}
        >
          <MailGlyph className="shrink-0" />
          {coolingDown ? `Resend in ${formatCooldown(remainingMs)}` : 'Resend email'}
        </Button>

        <p className="text-center text-xs text-navy-900/55">
          {coolingDown
            ? 'A short cooldown stops accidental repeats and email rate limits.'
            : 'Did not get it? Resend once, then wait a minute before trying again.'}
        </p>
        {kind === 'signup' ? (
          <ChannelLink src="signup" className="flex min-h-11 w-full items-center justify-center rounded-full border border-border bg-card px-5 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Follow AskAlert updates</ChannelLink>
        ) : null}
      </div>
    </AuthShell>
  );
}

export default function CheckEmailPage() {
  // Read from memory, never from the address. Opened directly or reloaded, there is nothing to show.
  const [state] = useState(readCheckEmail);
  if (state) return <CheckEmailBody {...state} />;
  return (
    <AuthShell title="Check your email" subtitle="Check your email for the confirmation link.">
      <Button href="/auth/sign-in/" className="w-full">
        Sign in
      </Button>
    </AuthShell>
  );
}
