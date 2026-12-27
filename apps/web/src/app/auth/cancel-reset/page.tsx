'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { AuthShell } from '../../../components/auth/auth-shell';
import { recovery } from '../../../lib/auth/account-security';

export default function CancelResetPage() {
  const [token, setToken] = useState('');
  const [outcome, setOutcome] = useState<'ask' | 'busy' | 'done' | 'gone'>('ask');

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get('token') ?? '');
  }, []);

  // A button, not the page load: mail scanners open links.
  const cancel = async () => {
    setOutcome('busy');
    const reply = await recovery('cancel_reset', { token });
    setOutcome(reply.ok ? 'done' : 'gone');
  };

  return (
    <AuthShell
      title={outcome === 'done' ? 'Reset cancelled' : 'Cancel the two-factor reset'}
      subtitle={
        outcome === 'done'
          ? 'Your two-factor authentication stays on. If you did not ask for the reset, change your password now.'
          : outcome === 'gone'
            ? 'There is no reset waiting for this link.'
            : 'Keep your two-factor authentication as it is.'
      }
      footer={
        <Link href="/auth/sign-in/" className="font-bold text-orange-700 dark:text-orange-400">
          Sign in
        </Link>
      }
    >
      {outcome === 'ask' || outcome === 'busy' ? (
        <Button type="button" className="min-h-11 w-full" loading={outcome === 'busy'} onClick={() => void cancel()}>
          Cancel the reset
        </Button>
      ) : null}
    </AuthShell>
  );
}
