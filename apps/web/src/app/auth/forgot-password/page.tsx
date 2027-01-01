'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, Input, useTurnstile } from '@askalert/ui';
import { AuthShell } from '../../../components/auth/auth-shell';
import { FORGOT_ANSWER, SIGN_IN_LOCKED, recovery, securityMessage } from '../../../lib/auth/account-security';
import { WhatsAppReset } from '../../../components/auth/whatsapp-reset';
import { clearHandedOffEmail, handedOffEmail } from '../../../lib/auth/email-handoff';

export default function ForgotPasswordPage() {
  const captcha = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const [identifier, setIdentifier] = useState(handedOffEmail);
  useEffect(clearHandedOffEmail, []);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [byWhatsApp, setByWhatsApp] = useState(false);

  const send = async () => {
    setNotice(null);
    if (!identifier.trim()) {
      setNotice('Enter your email or WhatsApp number.');
      return;
    }
    const reply = await captcha.run(
      async (token) => {
        const answer = await recovery('forgot', { identifier: identifier.trim(), captcha_token: token ?? '' });
        return { error: answer.ok ? null : (answer.code ?? 'failed') };
      },
      () => setLoading(true),
    );
    setLoading(false);
    if (!reply) return;
    setNotice(!reply.error ? FORGOT_ANSWER : reply.error === 'locked' ? SIGN_IN_LOCKED : reply.error === 'blocked' ? securityMessage('blocked') : 'That did not work. Try again.');
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle={byWhatsApp ? 'Confirm from the WhatsApp number on your account.' : 'By email, or from your verified WhatsApp number.'}
      footer={
        <Link href="/auth/sign-in/" className="font-bold text-orange-700 dark:text-orange-400">
          Back to sign in
        </Link>
      }
    >
      {byWhatsApp ? (
        <WhatsAppReset onEmail={() => setByWhatsApp(false)} />
      ) : (
      <div className="space-y-4">
        <Input
          label="Email or WhatsApp number"
          autoComplete="username"
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
        />
        {notice ? (
          <p role="status" className="rounded-2xl border border-border bg-surface-subtle px-3 py-2 text-sm text-foreground">
            {notice}
          </p>
        ) : null}
        {captcha.widget}
        <Button className="w-full" loading={loading} loadingText="Sending…" onClick={() => void send()}>
          Send reset link
        </Button>
        <Button className="w-full" variant="secondary" onClick={() => setByWhatsApp(true)}>
          Use WhatsApp instead
        </Button>
      </div>
      )}
    </AuthShell>
  );
}
